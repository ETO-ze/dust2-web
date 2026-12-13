"""Train, inspect and replay local Dust2 Web matches. No input hooks or external game clients."""
import argparse
import gzip
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from replay_reader import native, exported, POOL
from replay_policy import fit, evaluate, observe

REVISION=8
ROOT=Path(__file__).resolve().parents[2]


def put(path, data):
    path.parent.mkdir(parents=True,exist_ok=True)
    tmp=path.with_suffix(path.suffix+"."+str(os.getpid())+".tmp")
    tmp.write_text(json.dumps(data,ensure_ascii=False,separators=(",",":"),allow_nan=False),encoding="utf-8")
    os.replace(tmp,path)


def load(path, default=None):
    return json.loads(path.read_text(encoding="utf8")) if path.is_file() else default


def save_round(folder, key, game, r):
    target=folder/(key+".json.gz")
    tmp=target.with_suffix(f".{os.getpid()}.{threading.get_ident()}.tmp")
    with gzip.open(tmp,"wb",compresslevel=3) as f:
        f.write(json.dumps({"map":game["map"],"rate":game["rate"],"roster":game["roster"],**r},
                           separators=(",",":"),allow_nan=False).encode("utf8"))
    os.replace(tmp,target)


def sources(folders):
    result=[]
    for folder in folders:
        if not folder.is_dir(): raise ValueError("录像目录不存在："+str(folder))
        for f in sorted(folder.iterdir()):
            if f.suffix.lower() in (".zip",".dem") and not f.name.endswith(".sbr.zip") and "overpass" not in f.stem.lower():
                result.append(f)
    return result


def series(path):
    name=path.stem.casefold()
    if name.startswith("sample-2026-02-09_"):return "2026-02-09-vitality-furia"
    return re.sub(r"-m[1-9]-.*$","",name)


def exact(args):
    if args.exact.suffix.lower()!=".dem":raise ValueError("逐 tick 复盘需要原始 .dem")
    game=native(args.exact,step=1,only_round=args.round)
    if len(game["rounds"])!=1:raise ValueError("未找到完整回合")
    r=game["rounds"][0];dest=args.out/"rounds";dest.mkdir(parents=True,exist_ok=True)
    with args.exact.open("rb") as stream: digest=hashlib.file_digest(stream,"sha256").hexdigest()
    key="exact-"+digest[:16]+"-"+str(r["number"])
    save_round(dest,key,game,r)
    put(args.out/"exact.json",{"key":key,"map":game["map"],"number":r["number"],"step":1,"source":args.exact.name,"sha256":digest})
    print("逐 tick 回合就绪",key,"记录",r["first"],r["last"],flush=True)


def camera_trial(args, records, status):
    if not args.vision_weights:
        status["camera"]={"state":"no-local-checkpoint"};return
    # The same local lab can be inspected while its background worker is training.
    with open(args.out/"camera.lock","a+b") as lock:
        if os.name=="nt":
            import msvcrt
            lock.seek(0)
            try:msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
            except OSError:
                status["camera"]={"state":"training-in-another-process"};return
        else:
            import fcntl
            try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            except BlockingIOError:
                status["camera"]={"state":"training-in-another-process"};return
        return train_camera(args,records,status)


def train_camera(args, records, status):
    if not args.vision_weights:return
    native=[r for r in records if r["source"].endswith(".dem")]
    if len({r["series"] for r in native})<3:
        status["camera"]={"state":"waiting-for-three-native-series"};return
    with args.vision_weights.open("rb") as f:seed=hashlib.file_digest(f,"sha256").hexdigest()
    hashes=" ".join(sorted(r["hash"] for r in native))
    old_key=hashlib.sha256(("camera-v1 "+seed+" "+hashes).encode()).hexdigest()
    mix=hashlib.sha256()
    if args.rehearsal:
        for name in ("camera.json","train.json","train.deflate"):
            with (args.rehearsal/name).open("rb") as f:mix.update(hashlib.file_digest(f,"sha256").digest())
    key=hashlib.sha256(("camera-exact-64-v5 "+seed+" "+mix.hexdigest()+" "+hashes).encode()).hexdigest()
    folder=args.out/"camera-trials"/key
    previous=load(folder/"comparison.json")
    if not previous:
        folder.mkdir(parents=True,exist_ok=True)
        status.update(phase="camera-training",camera={"state":"fitting","dataset":key})
        put(args.out/"status.json",status)
        with (folder/"training.log").open("w",encoding="utf8") as log:
            steps=[]
            # Frames are independent of training recipe. Reuse the immutable original split.
            base=folder.parent/old_key
            parts=["camera.json",*(s+ext for s in ("train","val","test") for ext in (".json",".deflate"))]
            if all((base/p).is_file() for p in parts) and load(base/"camera.json").get("frameSchema")==2:
                for p in parts:shutil.copyfile(base/p,folder/p)
            else:steps.append(["node",str(ROOT/"scripts/bots/demo-camera-frames.mjs"),str(args.out),str(args.maps.resolve()),str(folder)])
            command=[sys.executable,str(ROOT/"scripts/bots/refine-demo-camera.py"),str(folder),str(args.vision_weights.resolve())]
            if args.rehearsal:command+=["--rehearsal",str(args.rehearsal.resolve())]
            steps.append(command)
            for command in steps:
                child=subprocess.Popen(command,cwd=ROOT,stdout=log,stderr=log)
                while child.poll() is None:
                    if args.watch and (args.out/"stop.request").exists():
                        child.terminate();child.wait();return
                    time.sleep(1)
                if child.returncode:
                    raise RuntimeError("视觉训练失败，诊断记录在 "+str(folder/"training.log"))
        previous=load(folder/"comparison.json")
    deployed=hashlib.sha256((ROOT/"server/data/bot-camera.onnx").read_bytes()).hexdigest()
    evaluation=folder/("operating-point-v1-"+deployed[:16]+".json")
    if not evaluation.is_file():
        subprocess.run(["node",str(ROOT/"scripts/bots/calibrate-room-camera.mjs"),str(folder),str(evaluation)],
                       cwd=ROOT,check=True,timeout=90,stdout=subprocess.DEVNULL)
    calibration=load(evaluation)
    put(args.out/"camera-thresholds.json",{k:calibration[k] for k in ("schema","modelSha256","threshold")})
    status["operatingPoint"]={"threshold":calibration["threshold"],"accepted":calibration["accepted"],"test":calibration["test"]}
    status["camera"]={"state":"candidate-for-room-test" if previous["improved"] else "retained-original",
                      "dataset":key,**previous}


def update(args, status):
    status.pop("error",None)
    cache_dir=args.out/"features"; folder=args.out/"rounds"
    folder.mkdir(parents=True,exist_ok=True);cache_dir.mkdir(parents=True,exist_ok=True)
    seen=load(args.out/"files.json",{});records=[];hashes=set();errors=[]
    for file in sources(args.inputs):
        stat=file.stat();identity=str(file.resolve());stamp=[REVISION,stat.st_size,stat.st_mtime_ns]
        if seen.get(identity,{}).get("stamp")==stamp:digest=seen[identity]["sha256"]
        else:
            with file.open("rb") as stream:digest=hashlib.file_digest(stream,"sha256").hexdigest()
        if digest in hashes:continue
        hashes.add(digest); entry=cache_dir/(digest+".json"); record=load(entry)
        if not record or record.get("version")!=REVISION:
            status.update(phase="reading",current=file.name);put(args.out/"status.json",status)
            print("读取",file.name,flush=True)
            try:
                game=native(file) if file.suffix.lower()==".dem" else exported(file)
                if game["map"] not in POOL:continue
                geometry=load(args.maps/game["map"]/"compiled"/"map.json")
                sites=geometry["sites"]
                centers={k:[sites[k][axis] for axis in ("x","y","z")] for k in ("A","B")}
                is_native=file.suffix.lower()==".dem"
                catalog=[];samples={}
                base={r["number"]:r for r in game["rounds"]}
                numbers=sorted(base)
                for start in range(0,len(numbers),3):
                    if args.watch and (args.out/"stop.request").exists():return True
                    chunk=numbers[start:start+3]
                    batch=native(file,step=1,only_round=chunk) if is_native else {**game,"rounds":[base[n] for n in chunk]}
                    if batch["roster"]!=game["roster"] or [r["number"] for r in batch["rounds"]]!=chunk:
                        raise ValueError("回合或阵容与原始录像不一致")
                    for r in batch["rounds"]:
                        if r["events"]!=base[r["number"]]["events"]:raise ValueError("回合事件与原录像不一致")
                        key=("exact-" if is_native else "")+digest[:16]+"-"+str(r["number"])
                        save_round(folder,key,batch,r)
                        catalog.append({"key":key,"map":game["map"],"source":file.name,"sha256":digest,
                                        "number":r["number"],"step":r["step"]})
                    for k,v in observe(batch,centers).items():samples.setdefault(k,[]).extend(v)
                    status.update(current=file.name,currentRound=chunk[-1],currentRounds=len(numbers),heartbeat=time.time(),pid=os.getpid())
                    put(args.out/"status.json",status)
                    del batch
                record={"geometry":geometry.get("sourceSha256"),"version":REVISION,"hash":digest,"source":file.name,
                        "series":series(file),"map":game["map"],"rounds":len(catalog),"catalog":catalog,"samples":samples}
                finished=file.stat()
                if (stat.st_size,stat.st_mtime_ns)!=(finished.st_size,finished.st_mtime_ns):
                    raise ValueError("录像仍在写入，稍后自动重试")
                put(entry,record)
            except Exception as e:
                errors.append({"source":file.name,"error":str(e)[:260]}); print("跳过",file.name,str(e)[:180],flush=True);continue
        records.append(record);seen[identity]={"stamp":stamp,"sha256":digest};put(args.out/"files.json",seen)
    groups=sorted({r["series"] for r in records})
    catalog=[i for r in records for i in r["catalog"]]
    put(args.out/"catalog.json",catalog)
    exact_rows=[r for r in catalog if r["key"].startswith("exact-")]
    put(args.out/"exact-catalog.json",exact_rows)
    if len(groups)<2:
        status.update(phase="awaiting-series",files=len(records),rounds=len(catalog),exactRounds=len(exact_rows),
                      current=None,errors=errors,trainRounds=0,holdoutRounds=0,accepted=False,metrics={},pid=os.getpid())
        put(args.out/"status.json",status)
        return not errors
    holdout="2026-02-09-vitality-furia" if "2026-02-09-vitality-furia" in groups else groups[-1]
    test=[r for r in records if r["series"]==holdout];train=[r for r in records if r["series"]!=holdout]
    model=fit(train); report=evaluate(model,test)
    def validated(name):
        row=report[name]
        return row["n"]>=12 and row["mae"]<=row["baselineMae"]
    accepted=bool(model["bursts"].get("rifle") and validated("bursts"))
    if not validated("watches"):model["watches"]={}
    if not validated("turns"):model["turns"]={}
    if not validated("burstRanges") or report["burstRanges"]["mae"]>=report["burstRanges"]["baselineMae"]:model["burstRanges"]={}
    if accepted:
        digest=hashlib.sha256(json.dumps(model,sort_keys=True,separators=(",",":")).encode()).hexdigest()
        put(args.out/"policy.json",{"schema":1,"hash":digest,"trainedMaps":sorted({r["map"] for r in train}),**model})
    status.update(phase="watching" if args.watch else "complete",current=None,accepted=accepted,errors=errors,
        files=len(records),exactRounds=len(exact_rows),rounds=len(catalog),trainRounds=sum(r["rounds"] for r in train),
        holdoutSeries=holdout,holdoutRounds=sum(r["rounds"] for r in test),metrics=report,
        sampleCounts={k:sum(len(r["samples"].get(k,[])) for r in train) for k in train[0]["samples"]},updated=time.time(),pid=os.getpid())
    try:
        camera_trial(args,records,status)
    except (OSError,ValueError,RuntimeError,subprocess.SubprocessError) as exc:
        status["camera"]={"state":"error","error":str(exc)[:250]}
        errors.append({"source":"local camera trial","error":str(exc)[:250]})
    status["phase"]="watching" if args.watch else "complete"
    put(args.out/"status.json",status)
    print("完成",status["files"],"段",len(catalog),"回合",report,flush=True)
    return not errors and status.get("camera",{}).get("state")!="training-in-another-process"


def viewer(args):
    three=ROOT/"node_modules/three"
    static={"/view.js":Path(__file__).with_name("replay-view.js"),
            "/vendor/three.module.js":three/"build/three.module.js","/vendor/three.core.js":three/"build/three.core.js",
            "/vendor/loaders/GLTFLoader.js":three/"examples/jsm/loaders/GLTFLoader.js",
            "/vendor/utils/SkeletonUtils.js":three/"examples/jsm/utils/SkeletonUtils.js",
            "/vendor/utils/BufferGeometryUtils.js":three/"examples/jsm/utils/BufferGeometryUtils.js"}
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*_):pass
        def do_GET(self):
            url=urlsplit(self.path).path
            asset=re.fullmatch(r"/map/(de_[a-z0-9]+)/(map\.gltf|map\.bin|prop-[a-f0-9]{16}\.webp)",url)
            cacheable=False
            mime="application/json"
            if url in static:
                file=static[url];mime="text/javascript";cacheable=url.startswith("/vendor/")
            elif asset and asset[1] in POOL:
                file=args.maps/asset[1]/"render"/asset[2]
                mime={".gltf":"model/gltf+json",".bin":"application/octet-stream",".webp":"image/webp"}[file.suffix]
                cacheable=True
                packed=file.with_suffix(file.suffix+".gz")
                if "gzip" in self.headers.get("Accept-Encoding","") and packed.is_file():file=packed
            elif url=="/":
                file=Path(__file__).with_name("replay-lab.html");mime="text/html; charset=utf-8"
            elif url in ("/status.json","/catalog.json","/exact.json","/exact-catalog.json"):file=args.out/url[1:]
            elif re.fullmatch(r"/rounds/(?:exact-)?[a-f0-9]{16}-[0-9]+\.json",url):file=args.out/(url[1:]+".gz")
            else:self.send_error(404);return
            if not file.is_file():self.send_error(404);return
            self.send_response(200)
            self.send_header("Content-Type",mime)
            if file.suffix==".gz":self.send_header("Content-Encoding","gzip")
            self.send_header("Cache-Control","private, max-age=300" if cacheable else "no-store")
            self.send_header("Vary","Accept-Encoding");self.send_header("Content-Length",str(file.stat().st_size));self.end_headers()
            try:
                with file.open("rb") as f:shutil.copyfileobj(f,self.wfile,64*1024)
            except (ConnectionResetError,ConnectionAbortedError,BrokenPipeError):pass
    return ThreadingHTTPServer(("127.0.0.1",args.port),Handler)


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--inputs",type=Path,nargs="+",default=[ROOT/"artifacts/vitality-local/replays"])
    ap.add_argument("--maps",type=Path,default=ROOT/"artifacts/performance-maps/maps-v1")
    ap.add_argument("--out",type=Path,default=ROOT/"artifacts/bot-lab")
    ap.add_argument("--vision-weights",type=Path,default=os.environ.get("DUSTII_CAMERA_WEIGHTS"),
                    help="Optional initial checkpoint for local game-camera training")
    ap.add_argument("--rehearsal",type=Path,default=os.environ.get("DUSTII_CAMERA_REHEARSAL"))
    ap.add_argument("--watch",action="store_true");ap.add_argument("--port",type=int,default=33560)
    ap.add_argument("--exact",type=Path);ap.add_argument("--round",type=int,default=1)
    ap.add_argument("--stop",action="store_true")
    args=ap.parse_args();args.out=args.out.resolve();args.out.mkdir(parents=True,exist_ok=True)
    if args.exact:return exact(args)
    if args.stop:
        (args.out/"stop.request").write_text("stop",encoding="ascii");return
    if not args.watch:return update(args,{})
    server=viewer(args);threading.Thread(target=server.serve_forever,daemon=True).start()
    stop=args.out/"stop.request";stop.unlink(missing_ok=True)
    last=None;retry=0;status=load(args.out/"status.json",{})
    print("复盘台 http://127.0.0.1:"+str(args.port),flush=True)
    try:
        while not stop.exists():
            try:
                snap=[(str(p),p.stat().st_mtime_ns,p.stat().st_size) for p in sources(args.inputs)]
                if snap!=last or (retry and time.monotonic()>=retry):
                    ok=update(args,status);last=snap;retry=0 if ok else time.monotonic()+300
            except Exception as e:
                status.update(phase="error",error=str(e)[:250]);last=snap if 'snap' in locals() else None;retry=time.monotonic()+60
            status.update(heartbeat=time.time(),pid=os.getpid());put(args.out/"status.json",status)
            for _ in range(15):
                if stop.exists():break
                time.sleep(1)
    finally:
        stop.unlink(missing_ok=True);server.shutdown();server.server_close()
        status.update(phase="stopped",heartbeat=time.time());put(args.out/"status.json",status)


if __name__=="__main__":main()

