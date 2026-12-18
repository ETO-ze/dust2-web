"""Decode every six-view walk, then rank broad, nearly flat grey polygons.

This is a review queue. Shadow, sky and an actual sheet of concrete can
also be smooth. No geometry is modified based on a colour heuristic.
"""
from pathlib import Path
import argparse
import json
import math
import cv2
import numpy as np

def inspect(face):
    size=face.shape[0]
    y=cv2.cvtColor(face,cv2.COLOR_BGR2GRAY)
    spread=cv2.morphologyEx(y,cv2.MORPH_GRADIENT,None)
    mask=cv2.inRange(spread,0,4)
    a,b,c=cv2.split(face)
    chroma=cv2.subtract(cv2.max(cv2.max(a,b),c),cv2.min(cv2.min(a,b),c))
    mask&=cv2.inRange(chroma,0,23)
    mask&=cv2.inRange(y,28,208)
    # Do not fuse regions over a high-contrast seam.
    if cv2.countNonZero(mask)<size*size*.035:return
    mask=cv2.morphologyEx(mask,cv2.MORPH_OPEN,None)
    contours,_=cv2.findContours(mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)
    for q in contours:
        area=cv2.contourArea(q)
        if area<size*size*.035:continue
        hull=cv2.convexHull(q)
        fit=area/max(1,cv2.contourArea(hull))
        if fit<.65:continue
        poly=cv2.approxPolyDP(hull,.03*cv2.arcLength(hull,True),True).reshape(-1,2)
        if not 3<=len(poly)<=6:continue
        # Favour a long diagonal crossing a doorway or a window.
        lengths=abs(poly-np.roll(poly,1,axis=0))
        diagonal=float(np.max(np.min(lengths,axis=1)))/size
        if diagonal<.16:continue
        score=fit*diagonal*math.sqrt(area/size**2)*(1.5 if len(poly)==3 else 1)
        x,y0,w,h=cv2.boundingRect(q)
        yield score,area/size**2,(x+w*.5,y0+h*.5),len(poly)

def direction(side,index,pixel):
    u,v=[w*2/side-1 for w in pixel]
    return np.array([[u,-v,-1],[1,-v,u],[-u,-v,1],[-1,-v,-u],[-u,1,v],[-u,-1,-v]])[index]

def scan(folder,keep):
    w=json.loads((folder/'walk.json').read_bytes())
    side=w['side']
    assert w['faces']==w['count']*6 and len(w['points'])==w['count']
    total=0
    blank=[]
    records=[]
    for i,x,y,z,crouch in w['points']:
        raw=(folder/(str(i)+'.jpg')).read_bytes()
        assert raw[:2]==b'\xff\xd8' and raw[-2:]==b'\xff\xd9'
        total+=len(raw)
        frame=cv2.imdecode(np.frombuffer(raw,dtype='u1'),cv2.IMREAD_COLOR)
        assert frame.shape==(side,6*side,3)
        for face in range(6):
            square=frame[:,face*side:(face+1)*side]
            low,high,_,_=cv2.minMaxLoc(cv2.cvtColor(square,cv2.COLOR_BGR2GRAY))
            if high<6 or low>249 or low==high:blank.append([i,face,int(low),int(high)])
            for score,area,pixel,corners in inspect(square):
                eye=np.array([x,y+(.95 if crouch else 1.62),z])
                vec=direction(side,face,pixel)
                vec/=np.linalg.norm(vec)
                records.append((score,i,face,area,eye,vec,corners))
    assert total==w['bytes']
    selected=[]
    for entry in sorted(records,key=lambda item:-item[0]):
        _,i,face,_,eye,vec,_=entry
        if any(np.linalg.norm(eye-p[4])<5 and vec@p[5]>.65 for p in selected):continue
        selected.append(entry)
        if len(selected)>=keep:break
    poses=[dict(point=i,face=face,score=round(score,4),area=round(area,4),corners=corners,
                eye=eye.tolist(),target=(eye+vec*5).tolist(),fov=83)
           for score,i,face,area,eye,vec,corners in selected]
    return {'id':w['id'],'faces':w['faces'],'blank':blank,'candidates':len(records),'poses':poses}

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('folder',type=Path)
    p.add_argument('output',type=Path)
    p.add_argument('--maps',default='all')
    p.add_argument('--keep',type=int,default=12)
    args=p.parse_args()
    cv2.setNumThreads(1)
    args.output.mkdir(exist_ok=True,parents=True)
    poses={}
    for folder in sorted(args.folder.glob('de_*')):
        if args.maps!='all' and folder.name not in args.maps.split(','):continue
        result=scan(folder,args.keep)
        poses[result['id']]=result['poses']
        (args.output/(result['id']+'.json')).write_text(json.dumps(result),encoding='utf8')
        print(folder.name,result['faces'],'faces',len(result['blank']),'uniform or clipped',result['candidates'],'to rank',flush=True)
    assert poses
    (args.output/'poses.json').write_text(json.dumps(poses),encoding='utf8')
