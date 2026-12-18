"""Construction-site enamel and cloth graphics for UV meshes without images.

The source still has the two sign boards including corner cuts and rigging.
Their original printed area lies between U=.1 and .9. The surrounding edge
is bleed, including at the V repeat on the inclined board. Print once when
packing, so there is no extra transparent layer, typeface or browser request.
"""
from PIL import Image,ImageDraw,ImageFont
import numpy as np

INK='#142127'
PAPER='#fffbea'
GOLD='#ffbc2e'
BLUE='#156195'
RED='#b02c20'
S=3

def label(draw,y,text,px,colour,centre=256,stroke=1.):
    font=ImageFont.load_default(size=int(px*S))
    weight=int(S*stroke)
    box=draw.textbbox((0,0),text,font=font,stroke_width=weight)
    x=S*centre-(box[0]+box[2])/2
    y=S*y-(box[1]+box[3])/2
    draw.text((x,y),text,font=font,fill=colour,stroke_width=weight,stroke_fill=colour)

def board(side,fall):
    art=Image.new('RGB',(512*S,512*S),PAPER)
    g=ImageDraw.Draw(art)
    def outline(q,colour,width):
        g.line([(int(x*S),int(y*S)) for x,y in q],colour,int(width*S),joint='curve')
    def poly(q,colour):
        g.polygon([(int(x*S),int(y*S)) for x,y in q],fill=colour)
    def disk(x,y,r,colour):
        g.ellipse(((x-r)*S,(y-r)*S,(x+r)*S,(y+r)*S),fill=colour)
    g.rounded_rectangle((66*S,13*S,446*S,499*S),radius=19*S,outline=INK,width=6*S)
    tone=RED if fall else BLUE
    g.rounded_rectangle((76*S,24*S,436*S,117*S),radius=12*S,fill=tone)
    label(g,70,'DANGER' if fall else 'NOTICE',65,PAPER,stroke=2.2)
    if fall:
        # A figure falling past the edge of a scaffold.
        triangle=[(256,137),(369,324),(143,324),(256,137)]
        poly(triangle,GOLD)
        outline(triangle,INK,11)
        poly([(174,300),(224,300),(224,317),(174,317)],INK)
        outline([(215,285),(247,252),(282,269)],INK,12)
        outline([(227,252),(224,224),(265,251)],INK,12)
        outline([(248,245),(281,270)],INK,21)
        outline([(265,256),(275,219)],INK,11)
        outline([(280,268),(303,302)],INK,11)
        disk(304,273,15,INK)
        label(g,375,'FALL HAZARD',44,INK,stroke=1.42)
        label(g,426,'USE FALL PROTECTION',26,INK)
        for j in range(12):
            x=93+j*27
            poly([(x,470),(x+13,450),(x+27,450),(x+14,470)],INK)
    else:
        # Hard hat with a short visor and inset reinforcing ribs.
        disk(256,237,104,BLUE)
        poly([(202,220),(208,249),(217,261),(220,283),(194,297),
              (219,316),(250,326),(288,321),(276,298),(276,280),
              (295,280),(299,252),(311,250),(299,232),(299,220)],PAPER)
        disk(249,216,51,PAPER)
        outline([(186,223),(310,223)],BLUE,14)
        outline([(191,216),(321,216)],PAPER,8)
        poly([(229,175),(234,159),(260,159),(267,175)],PAPER)
        for x in (231,260):
            outline([(x,170),(x-2,201)],BLUE,5)
        outline([(263,232),(263,251),(255,256)],BLUE,6)
        label(g,382,'HARD HAT AREA',40,INK,stroke=1.28)
        label(g,431,'BEYOND THIS POINT',28,INK)
        outline([(91,465),(421,465)],BLUE,8)
    for x in (79,433):
        for y in (47,464):
            disk(x,y,4.6,'#717473')
            disk(x-1,y-1,2.25,'#b8b8a6')
    return art.resize((side,side),Image.Resampling.LANCZOS)

def drop_retired_tarps(w,patch):
    # The previous export had two unlabelled ochre tarps. Their seams were
    # coarsened, so use the bounds of each authored fold and the legacy tag.
    # The adjacent orange barrel has the same tag but is outside both boxes.
    covers=[]
    for i,k,p,m in w.raw_primitives():
        if m!=79:continue
        v,f=w.geometry(i,p)
        vertices=v[f].reshape(-1,3)
        covers.append((vertices.min(0)-.024,vertices.max(0)+.024))
    count=0
    for t in w.tiles:
        if t.kind!='base':continue
        hits=np.flatnonzero((t.mid<0)&(t.rgba[t.faces[:,0],3]==100))
        if not len(hits):continue
        p=t.tri[hits]
        lo,hi=p.min(1),p.max(1)
        match=np.logical_or.reduce([((lo>=a)&(hi<=b)).all(1) for a,b in covers])
        patch.drop(t,hits[match])
        count+=int(match.sum())
    assert count==1040,count
