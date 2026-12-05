"""Train and export the local two-class Ultralytics detector for the room camera."""
import argparse
import json
import os
import zlib
from pathlib import Path

import numpy as np
from PIL import Image
from ultralytics import YOLO


def materialize(root):
    meta=json.loads((root/"camera.json").read_text())
    w,h=meta["width"],meta["height"]
    palette=np.asarray(meta["palette"],dtype=np.uint8)
    for split in ("train","val","test"):
        labels=json.loads((root/(split+".json")).read_text())
        images=np.frombuffer(zlib.decompress((root/(split+".deflate")).read_bytes()),np.uint8).reshape(-1,h,w)
        (root/"images"/split).mkdir(parents=True,exist_ok=True)
        (root/"labels"/split).mkdir(parents=True,exist_ok=True)
        for i,(image,boxes) in enumerate(zip(images,labels,strict=True)):
            Image.fromarray(palette[image]).save(root/"images"/split/f"{i:04}.png")
            text="".join(f"{c} {(l+r)/(2*w):.7f} {(t+b)/(2*h):.7f} {(r-l)/w:.7f} {(b-t)/h:.7f}\n"
                         for c,l,t,r,b in boxes)
            (root/"labels"/split/f"{i:04}.txt").write_text(text)
    data=root/"dataset.yaml"
    data.write_text(f"path: {root.as_posix()}\ntrain: images/train\nval: images/val\ntest: images/test\nnames: [CT, T]\n")
    return data


if __name__=="__main__":
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("directory",type=Path)
    ap.add_argument("--epochs",type=int,default=32)
    ap.add_argument("--device",default="cpu")
    args=ap.parse_args()
    root=args.directory.resolve()
    data=materialize(root)
    # P2 preserves distant silhouettes. Two detection scales keep the room worker small.
    config=root/"camera-yolo.yaml"
    config.write_text("nc: 2\nbackbone:\n  - [-1, 1, Conv, [8, 3, 2]]\n  - [-1, 1, Conv, [16, 3, 2]]\n"
                      "  - [-1, 1, Conv, [24, 3, 2]]\nhead:\n  - [[1, 2], 1, Detect, [nc]]\n")
    os.environ.setdefault("YOLO_OFFLINE","true")
    model=YOLO(str(config),task="detect")
    model.train(data=str(data),imgsz=128,epochs=args.epochs,batch=32,device=args.device,
                workers=0,project=str(root/"training"),name="camera",exist_ok=True,
                pretrained=False,rect=True,seed=7421,optimizer="AdamW",lr0=.003,
                mosaic=0,mixup=0,scale=0,translate=0,fliplr=.5,hsv_h=0,hsv_s=0,hsv_v=0,
                plots=False,save=True,verbose=False,amp=False)
    best=YOLO(str(root/"training/camera/weights/best.pt"))
    results=best.val(data=str(data),split="test",imgsz=128,batch=32,rect=True,device=args.device,
                     workers=0,plots=False,project=str(root/"training"),name="held-out",exist_ok=True)
    print("held-out",results.results_dict,flush=True)
    (root/"metrics.json").write_text(json.dumps(results.results_dict,indent=2))
    best.export(format="onnx",imgsz=(96,128),opset=17,simplify=False,dynamic=False)
