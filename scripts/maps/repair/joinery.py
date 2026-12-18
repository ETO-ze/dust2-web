"""Small opaque fittings in map metres. No additional shader or texture."""
from functools import lru_cache
from math import cos,sin,pi
import numpy as np
from finishes import coating

UP=np.array([0.,1.,0.])
RIGHT=np.array([1.,0.,0.])
OUT=np.array([0.,0.,1.])
DARK='273539'
GOLD='efab36'
IVORY='f6edd2'

@lru_cache(maxsize=None)
def finish(paint,scale):
    paint=(paint,255) if isinstance(paint,str) else paint
    c=coating(paint)
    c[:3]=np.rint(c[:3]*scale).clip(1,255)
    return c

class Model:
    def __init__(self):
        self.tri=[]
        self.tint=[]
    def triangle(self,a,b,c,color,light=1.):
        self.tri.append([a,b,c])
        self.tint.append(finish(color,light))
    def quad(self,a,b,c,d,color,light=1.):
        self.triangle(a,b,c,color,light)
        self.triangle(c,d,a,color,light)
    def flush(self,patch,kind=0):
        if not self.tri:return
        t=np.asarray(self.tri,dtype='f')
        assert np.all(np.linalg.norm(np.cross(t[:,1]-t[:,0],t[:,2]-t[:,0]),axis=1)>1e-8)
        patch.add(t,self.tint,kind)
        patch.meta['fittings' if kind==0 else 'exterior']=len(t)

class Frame:
    """Local origin on the part, x right, y up, z out toward the viewer."""
    def __init__(self,model,origin,front=OUT,up=UP):
        self.model=model
        self.origin=np.asarray(origin,dtype=float)
        self.z=np.asarray(front)/np.linalg.norm(front)
        x=np.cross(up,self.z)
        self.x=x/np.linalg.norm(x)
        self.y=np.cross(self.z,self.x)
    def p(self,x,y,z):
        return self.origin+x*self.x+y*self.y+z*self.z
    def plane(self,x,y,z,w,h,paint,light=1.):
        self.model.quad(self.p(x,y,z),self.p(x+w,y,z),self.p(x+w,y+h,z),self.p(x,y+h,z),paint,light)
    def panel(self,x,y,z,w,h,paint,light=1.):
        self.plane(x-w/2,y-h/2,z,w,h,paint,light)
    def stroke(self,x,y,xx,yy,z,w,paint):
        unit=w*.5/np.hypot(yy-y,xx-x)
        dx,dy=(y-yy)*unit,(xx-x)*unit
        self.model.quad(self.p(x-dx,y-dy,z),self.p(xx-dx,yy-dy,z),
                        self.p(xx+dx,yy+dy,z),self.p(x+dx,y+dy,z),paint)
    def rim(self,x,y,z,w,h,s,paint):
        for k in [-1,1]:
            self.panel(x+k*(w-s)*.5,y,z,s,h,paint)
            self.panel(x,y+k*(h-s)*.5,z,w-2*s,s,paint)
    def box(self,x,y,z,w,h,d,paint):
        c=self.p(x,y,z)
        a,b,e=self.x*w*.5,self.y*h*.5,self.z*d*.5
        # Six closed faces, including backs on freestanding fittings.
        for u,v,n,light in [(a,b,e,1.),(b,e,a,.81),(e,a,b,1.07),
                            (b,a,-e,.78),(e,b,-a,.72),(a,e,-b,.58)]:
            q=c+n
            self.model.quad(q-u-v,q+u-v,q+u+v,q-u+v,paint,light)
    def disk(self,x,y,z,r,color,n=12):
        c=self.p(x,y,z)
        loop=[c+r*(self.x*cos(t*2*pi/n)+self.y*sin(t*2*pi/n)) for t in range(n)]
        for i,v in enumerate(loop):
            self.model.triangle(c,loop[i-1],v,color)
    def tube(self,a,b,r,color,n=6,caps=True):
        p,q=self.p(*a),self.p(*b)
        d=(q-p)/np.linalg.norm(q-p)
        x=np.cross(d,self.z if abs(d@self.z)<.92 else self.y)
        x/=np.linalg.norm(x)
        y=np.cross(d,x)
        loop=[x*cos((t+.5)*2*pi/n)+y*sin((t+.5)*2*pi/n) for t in range(n)]
        for i,v in enumerate(loop):
            u=loop[i-1]
            gain=round(.84+.24*float(((u+v)*.5)@np.array([.36,.8,.46])),2)
            self.model.quad(p+u*r,p+v*r,q+v*r,q+u*r,color,gain)
            if caps:
                self.model.triangle(p,p+v*r,p+u*r,color,.76)
                self.model.triangle(q,q+u*r,q+v*r,color)
    def badge(self,x,y,z,h,paint):
        # Slanted rail mark on the carriage and the enamel platform plates.
        for k in [-1,0,1]:
            a=x+(k*.39-.16)*h
            b=y-h*.5
            self.model.quad(self.p(a-.13*h,b,z),self.p(a+.13*h,b,z),
                            self.p(a+.45*h,b+h,z),self.p(a+.19*h,b+h,z),paint)
    def number(self,s,x,y,z,h,paint):
        # Chamfered industrial wayfinding figures at actual sign scale.
        bars={
           '0':'abcedf','1':'bc','2':'abged','3':'abgcd','4':'fgbc',
           '5':'afgcd','6':'afgecd','7':'abc','8':'abcdefg','9':'abfgcd',
        }
        for j,digit in enumerate(s):
            u=x+(j-(len(s)-1)*.5)*h*.735
            for b in bars[digit]:
                if b in 'agd':
                    v=y+{'a':.43,'g':0,'d':-.43}[b]*h
                    self.panel(u,v,z,.426*h,.14*h,paint)
                elif digit=='1':
                    if b=='b':
                        self.panel(u,y,z,.143*h,h,paint)
                        self.stroke(u-.17*h,y+.31*h,u-.01*h,y+.445*h,z+.001,.126*h,paint)
                else:
                    sign=1 if b in 'bc' else -1
                    top=1 if b in 'fb' else -1
                    self.panel(u+sign*.224*h,y+top*.219*h,z+.001,.139*h,.408*h,paint)
    def arrow(self,x,y,z,h,sign,paint):
        self.panel(x-.03*sign*h,y,z,1.09*h,.196*h,paint)
        for k in [-1,1]:
            self.stroke(x+.025*h*sign,y+k*.46*h,x+.523*h*sign,y,z+.001,.192*h,paint)
