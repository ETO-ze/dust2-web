"""Fine-tune the game's own room-camera detector and evaluate untouched competition frames."""
import argparse
import json
import os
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

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("samples",type=Path);ap.add_argument("weights",type=Path)
    ap.add_argument("--epochs",type=int,default=6);args=ap.parse_args()
    torch.set_num_threads(2);torch.set_num_interop_threads(1)
    root=args.samples.resolve();labels=training.materialize(root)
    cfg=dict(data=str(labels),imgsz=128,batch=16,device="cpu",workers=0,rect=True,
             project=str(root/"fit"),plots=False,verbose=False,exist_ok=True)
    baseline=YOLO(str(args.weights.resolve()))
    before=metrics(baseline,cfg,"test","original-test")
    baseline.train(**cfg,name="candidate",epochs=args.epochs,seed=42,optimizer="AdamW",lr0=.0003,
        warmup_epochs=0,patience=4,fliplr=.5,mosaic=0,mixup=0,scale=0,translate=0,hsv_h=0,hsv_s=0,hsv_v=0,
        cache=False,amp=False,deterministic=True)
    best=YOLO(str(root/"fit/candidate/weights/best.pt"))
    after=metrics(best,cfg,"test","candidate-test")
    # Keep candidate weights for inspection. Runtime model changes require an explicit export and room test.
    improved=after["metrics/mAP50-95(B)"]>=before["metrics/mAP50-95(B)"]+.01 and all(after[k]>=before[k]-.01 for k in before)
    output={"heldOut":json.loads((root/"camera.json").read_text())["split"]["test"],"original":before,"candidate":after,"improved":improved}
    (root/"comparison.json").write_text(json.dumps(output,ensure_ascii=False,indent=2),encoding="utf8")
    print(json.dumps(output),flush=True)
if __name__=="__main__":main()

