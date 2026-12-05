"""Train, inspect and replay local Dust2 Web matches. No input hooks or external game clients."""
import argparse
import gzip
import hashlib
import json
import os
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from replay_reader import native, exported, POOL
from replay_policy import fit, evaluate, observe

REVISION=3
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
    tmp=target.with_suffix(".tmp")
    with gzip.open(tmp,"wt",encoding="utf8",compresslevel=3) as f:
        json.dump({"map":game["map"],"rate":game["rate"],"roster":game["roster"],**r},f,separators=(",",":"),allow_nan=False)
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


def update(args, status):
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
                sites=load(args.maps/game["map"]/"compiled"/"map.json")["sites"]
                centers={k:[sites[k][axis] for axis in ("x","y","z")] for k in ("A","B")}
                samples=observe(game,centers)
                catalog=[]
                for r in game["rounds"]:
                    key=digest[:16]+"-"+str(r["number"])
                    save_round(folder,key,game,r)
                    catalog.append({"key":key,"map":game["map"],"source":file.name,"number":r["number"],"step":r["step"]})
                record={"version":REVISION,"hash":digest,"source":file.name,"series":series(file),"map":game["map"],
                        "rounds":len(catalog),"catalog":catalog,"samples":samples}
                put(entry,record)
            except Exception as e:
                errors.append({"source":file.name,"error":str(e)[:260]}); print("跳过",file.name,str(e)[:180],flush=True);continue
        records.append(record);seen[identity]={"stamp":stamp,"sha256":digest};put(args.out/"files.json",seen)
    groups=sorted({r["series"] for r in records})
    catalog=[i for r in records for i in r["catalog"]]
    put(args.out/"catalog.json",catalog)
    if len(groups)<2:raise ValueError("至少需要两个独立系列赛用于训练和留出验证。"+str(errors[:1]))
    holdout="2026-02-09-vitality-furia" if "2026-02-09-vitality-furia" in groups else groups[-1]
    test=[r for r in records if r["series"]==holdout];train=[r for r in records if r["series"]!=holdout]
    model=fit(train); report=evaluate(model,test)
    def validated(name):
        row=report[name]
        return row["n"]>=12 and row["mae"]<=row["baselineMae"]
    accepted=bool(model["bursts"].get("rifle") and validated("bursts"))
    if not validated("turns"):model["turns"]={}
    if accepted:
        digest=hashlib.sha256(json.dumps(model,sort_keys=True,separators=(",",":")).encode()).hexdigest()
        put(args.out/"policy.json",{"schema":1,"hash":digest,"trainedMaps":sorted({r["map"] for r in train}),**model})
    status.update(phase="watching" if args.watch else "complete",current=None,accepted=accepted,errors=errors,
        files=len(records),rounds=len(catalog),trainRounds=sum(r["rounds"] for r in train),
        holdoutSeries=holdout,holdoutRounds=sum(r["rounds"] for r in test),metrics=report,
        sampleCounts={k:sum(len(r["samples"][k]) for r in train) for k in model},updated=time.time(),pid=os.getpid())
    put(args.out/"status.json",status)
    print("完成",status["files"],"段",len(catalog),"回合",report,flush=True)
    return not errors


def viewer(args):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*_):pass
        def do_GET(self):
            url=urlsplit(self.path).path
            if url=="/":file=Path(__file__).with_name("replay-lab.html")
            elif url in ("/status.json","/catalog.json","/exact.json"):file=args.out/url[1:]
            elif re.fullmatch(r"/rounds/(?:exact-)?[a-f0-9]{16}-[0-9]+\.json",url):file=args.out/(url[1:]+".gz")
            else:self.send_error(404);return
            if not file.is_file():self.send_error(404);return
            data=file.read_bytes();self.send_response(200)
            self.send_header("Content-Type","text/html; charset=utf-8" if url=="/" else "application/json")
            if file.suffix==".gz":self.send_header("Content-Encoding","gzip")
            self.send_header("Cache-Control","no-store");self.send_header("Content-Length",str(len(data)));self.end_headers()
            self.wfile.write(data)
    return ThreadingHTTPServer(("127.0.0.1",args.port),Handler)


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--inputs",type=Path,nargs="+",default=[ROOT/"artifacts/vitality-local/replays"])
    ap.add_argument("--maps",type=Path,default=ROOT/"artifacts/performance-maps/maps-v1")
    ap.add_argument("--out",type=Path,default=ROOT/"artifacts/bot-lab")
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

