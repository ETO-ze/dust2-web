"""Fine-tune the game's own room-camera detector and evaluate untouched competition frames."""
import argparse
import json
import os
import random
import zlib
import numpy as np
from PIL import Image
from pathlib import Path
os.environ.setdefault("YOLO_OFFLINE","true")
os.environ.setdefault("OMP_NUM_THREADS","2")
os.environ.setdefault("MKL_NUM_THREADS","2")
import torch
from ultralytics import YOLO
import importlib.util
spec=importlib.util.spec_from_file_location("camera_training",Path(__file__).with_name("train-camera-yolo.py"))
training=importlib.util.module_from_spec(spec)
spec.loader.exec_module(training)

def metrics(model,settings,split,name):
    r=model.val(**settings,split=split,name=name).results_dict
    return {key:round(float(r[key]),6) for key in ("metrics/precision(B)","metrics/recall(B)","metrics/mAP50(B)","metrics/mAP50-95(B)")}

def add_rehearsal(destination, source):
    """Mix only original training frames. Never draw from validation or test."""
    meta=json.loads((source/"camera.json").read_text())
    target=json.loads((destination/"camera.json").read_text())
    if any(meta[k]!=target[k] for k in ("width","height","palette")):
        raise ValueError("Room camera geometry or palette differs")
    width,height=meta["width"],meta["height"]
    labels=json.loads((source/"train.json").read_text())
    images=np.frombuffer(zlib.decompress((source/"train.deflate").read_bytes()),np.uint8).reshape(-1,height,width)
    if len(images)!=len(labels):raise ValueError("Rehearsal labels do not match images")
    count=min(len(labels),len(json.loads((destination/"train.json").read_text())))
    palette=np.asarray(meta["palette"],dtype=np.uint8)
    for i in random.Random(7421).sample(range(len(labels)),count):
        name=f"room-{i:05}"
        Image.fromarray(palette[images[i]]).save(destination/"images/train"/(name+".png"))
        lines=[f"{c} {(l+r)/(2*width):.7f} {(t+b)/(2*height):.7f} {(r-l)/width:.7f} {(b-t)/height:.7f}" for c,l,t,r,b in labels[i]]
        (destination/"labels/train"/(name+".txt")).write_text("\n".join(lines),encoding="ascii")
    return count

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("samples",type=Path);ap.add_argument("weights",type=Path)
    ap.add_argument("--epochs",type=int,default=6);ap.add_argument("--rehearsal",type=Path);args=ap.parse_args()
    torch.set_num_threads(2);torch.set_num_interop_threads(1)
    root=args.samples.resolve();labels=training.materialize(root)
    rehearsed=add_rehearsal(root,args.rehearsal) if args.rehearsal else 0
    cfg=dict(data=str(labels),imgsz=128,batch=16,device="cpu",workers=0,rect=True,
             project=str(root/"fit"),plots=False,verbose=False,exist_ok=True)
    baseline=YOLO(str(args.weights.resolve()))
    before=metrics(baseline,cfg,"test","original-test")
    # Validation fuses batch-normalization into convolutions. Train from a fresh,
    # unfused checkpoint so the detector actually inherits all pretrained layers.
    candidate=YOLO(str(args.weights.resolve()))
    candidate.train(**cfg,name="candidate",epochs=args.epochs,seed=42,optimizer="AdamW",lr0=.00008,freeze=2,
        warmup_epochs=0,patience=4,fliplr=.5,mosaic=0,mixup=0,scale=0,translate=0,hsv_h=0,hsv_s=0,hsv_v=0,
        cache=False,amp=False,deterministic=True)
    best=YOLO(str(root/"fit/candidate/weights/best.pt"))
    after=metrics(best,cfg,"test","candidate-test")
    # Keep candidate weights for inspection. Runtime model changes require an explicit export and room test.
    improved=after["metrics/mAP50-95(B)"]>=before["metrics/mAP50-95(B)"]+.01 and all(after[k]>=before[k]-.01 for k in before)
    output={"rehearsalTrainFrames":rehearsed,"heldOut":json.loads((root/"camera.json").read_text())["split"]["test"],"original":before,"candidate":after,"improved":improved}
    (root/"comparison.json").write_text(json.dumps(output,ensure_ascii=False,indent=2),encoding="utf8")
    print(json.dumps(output),flush=True)
if __name__=="__main__":main()

