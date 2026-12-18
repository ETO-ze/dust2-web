"""Small deterministic regression tests. No client or source library required."""
from types import SimpleNamespace
import unittest

import numpy as np
import shapely

from garage import split_panels
from hardware import courtyard_tables
from occluders import project,key
from package import sorted_cells
from sky_check import directions,unpack
from visibility import samples
from world import link_shared_faces


class Repairs(unittest.TestCase):
    def test_arch_normal_packing_keeps_hard_edges_order_and_contact(self):
        from sandstone import finish_archways
        # Two adjacent faces share a position but not a normal. The original
        # accessor indices also differ from the rebased geometry indices.
        raw = dict(accessors=[
            dict(bufferView=0, componentType=5123, type='SCALAR', count=6),
            dict(bufferView=1, componentType=5126, type='VEC3', count=10)],
            bufferViews=[{}, dict(byteOffset=12)])
        normals = np.zeros((10, 3), dtype='<f4')
        normals[4:7] = [1, 1, 0]
        normals[7:] = [0, 0, 1]
        data = np.arange(4, 10, dtype='<u2').tobytes() + normals.tobytes()
        xyz = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], dtype='f')
        faces = np.array([[0, 1, 2], [0, 2, 3]])
        prim = dict(indices=0, attributes={'NORMAL': 1})
        w = SimpleNamespace(raw=raw, data=data, matrices={0: np.diag([2., 1., .5, 1.])},
                            raw_primitives=lambda: [(0, 0, prim, 76)],
                            geometry=lambda *args: (xyz, faces))
        palette = np.zeros((80, 4), dtype='u1')
        palette[76] = [100, 80, 60, 40]
        colors = np.broadcast_to(np.array([[75, 60, 45, 40], [2, 5, 8, 93],
                                           [100, 80, 60, 40]], 'u1')[:, None, :], (3, 3, 4))
        tris = xyz[faces[[1, 0, 0]]]
        patch = SimpleNamespace(layers={0: [(tris, colors)]})
        finish_archways(w, patch, SimpleNamespace(palette=palette))
        _, packed = patch.layers[0][0]
        np.testing.assert_array_equal(packed[:, 0, 3], [140, 93, 140])
        np.testing.assert_array_equal(packed[1], colors[1])
        decoded = packed[:, 0, :3] / 127.5 - 1.
        np.testing.assert_allclose(decoded[0], [.75, 0, 0], atol=.004)
        np.testing.assert_allclose(decoded[2], np.array([0, 2, -1]) / np.sqrt(5), atol=.004)
        self.assertFalse(colors.flags.writeable)
        self.assertEqual(colors[0, 0, 3], 40)

    def test_plaster_relief_retains_average_colour_and_flat_normals(self):
        from sheets import relief_detail
        from PIL import Image
        col=Image.new('RGB',(32,32),(183,166,144))
        neutral=Image.new('RGB',(32,32),(128,128,255))
        self.assertTrue(np.array_equal(np.asarray(relief_detail(col,neutral,32)),np.asarray(col)))
        heights=np.array(neutral)
        heights[:16,:,1]=149
        heights[16:,:,1]=107
        relief=np.array(relief_detail(col,Image.fromarray(heights),16)).astype(float)
        carving=np.array(relief_detail(col,Image.fromarray(heights).resize((16,16)),16,carved=True))
        self.assertGreater(int(carving[3,1,0]),int(carving[12,1,0])+20)
        np.testing.assert_allclose(carving.mean((0,1)),[183,166,144],atol=.5)
        np.testing.assert_allclose(relief.mean((0,1)),[183,166,144],atol=.5)
        self.assertGreater(relief[3].mean(),relief[12].mean()+12)
        self.assertLessEqual(np.abs(relief-[183,166,144]).max(),18)

    def test_exact_face_attribution_survives_index_reordering(self):
        pos=np.array([[0,0,0],[.1,.2,1.],[.8,.1,.2],[.6,.1,.1]])
        ref=pos[[0,1,2,2,0,1]]
        source=np.array([[0,1,2],[3,4,5]])
        labels=np.array([10,11,10,12,11,10])
        new=np.array([[2,1,0],[3,1,2]])
        self.assertEqual(link_shared_faces(pos,new,np.arange(2),ref,source,labels),
                         {0:frozenset([10,11,12])})

    def test_grille_edge_tracks_the_paint_line_and_preserves_area(self):
        rng=np.random.default_rng(38)
        t=rng.uniform(-1.,1.,(90,3,3))
        t[0,0,1]=0.
        split=split_panels(t,1,0.)
        self.assertFalse(np.any((split[:,:,1].min(1)<-1e-7)&(split[:,:,1].max(1)>1e-7)))
        def area(a):
            return np.linalg.norm(np.cross(a[:,1]-a[:,0],a[:,2]-a[:,0]),axis=1).sum()
        self.assertAlmostEqual(area(t),area(split),places=8)

    def test_a_partition_with_a_window_does_not_hide_the_view(self):
        zone=np.array([[-4.,0.,0.]])
        lo=np.array([[3.,-.5,-.5]])
        hi=np.array([[5.,.5,.5]])
        wall=shapely.box(-4,-4,4,4)
        window=wall.difference(shapely.box(.25,.25,.6,.6))
        for poly,visible in [(wall,False),(window,True)]:
            active=np.ones((1,1),bool)
            project(zone,1.,lo,hi,0,[1,2],0.,poly,active,1)
            self.assertEqual(active[0,0],visible)
        # A box crossing the occluder plane is never occluded by it.
        active=np.ones((1,1),bool)
        project(zone,1.,lo-4,hi,0,[1,2],0.,wall,active,1)
        self.assertTrue(active[0,0])

    def test_shop_sign_atlas_preserves_edge_geometry_and_label_gutters(self):
        from sheets import shop_panels,SIGN_PAD,SIGN_TOP
        a,b,c,d=np.array([[3.,0.,.5],[0.,.1,.5],[0.,.6,.5],[3.,.5,.5]],dtype='f')
        tri=np.array([[a,b,c],[a,c,d],[d,a,b]])
        uv=np.array([[[.003,.98242],[.996,.98242],[.996,.18665]],
                     [[.003,.98242],[.996,.18665],[.003,.18665]],
                     [[-.50,.10],[.50,.12],[.50,.15]]],dtype='f')
        faces,st=shop_panels(tri,uv,352)
        self.assertEqual(len(faces),5)
        np.testing.assert_array_equal(faces[0],tri[-1])
        np.testing.assert_array_equal(st[0],uv[-1])
        # Both halves share the exact rail, including the slight rotation.
        np.testing.assert_array_equal(faces[1,1:],faces[4,[0,2]])
        def normal(t):
            return np.cross(t[:,1]-t[:,0],t[:,2]-t[:,0]).sum(0)
        np.testing.assert_allclose(normal(tri),normal(faces),rtol=.00001)
        self.assertGreaterEqual(st[1:,:,0].min()*352,SIGN_PAD-.01)
        self.assertLessEqual(st[1:,:,0].max()*352,352-SIGN_PAD+.01)
        self.assertGreaterEqual(st[1:,:,1].min()*352,SIGN_TOP+SIGN_PAD-.01)
        self.assertGreaterEqual((st[3:,:,1].min()-st[1:3,:,1].max())*352,2*SIGN_PAD-.01)

    def test_negative_observer_cells_use_floor(self):
        cells=key(np.array([[-.01,0.,0.],[0.,0.,0.],[0.,-2.001,0.],[0.,0.,1.99]]))
        np.testing.assert_array_equal(cells,[-1048576,0,-2048,0])

    def test_glazing_and_exterior_still_have_a_slot_in_the_checker(self):
        class Stub:
            def cast(self,o,d):
                return np.zeros(len(d),dtype='i'),None
        w=SimpleNamespace(eyes=np.array([[0.,1.,0.]]))
        got=samples(w,Stub(),np.array([-1,-1]),np.array([0]),3,16)
        np.testing.assert_array_equal(got,[[True,False,False]])

    def test_cubemap_directions_and_gl_run_decoding(self):
        v=directions(192).reshape(5,192,192,3)
        np.testing.assert_allclose(v[4,95,95],[0,-1,0],atol=.006)
        self.assertLess(v[4,111,140,0],0)
        self.assertGreater(v[4,111,140,2],0)
        points,rays=unpack([[8,[(19<<9)+3]], [9,[]], [10,[(27<<9)+2]]],3)
        np.testing.assert_array_equal(points,[3,3,3,5,5])
        np.testing.assert_array_equal(rays,[19,20,21,27,28])

    def test_zenith_camera_and_floor_camera_share_the_horizon(self):
        lower=directions(96).reshape(5,96,96,3)
        upper=directions(96,True).reshape(5,96,96,3)
        np.testing.assert_allclose(upper[:4],lower[:4])
        np.testing.assert_allclose(upper[4,47,47],[0.,1.,0.],atol=.011)
        self.assertTrue((upper[:4,48:,:,1]>0).all())
        # Looking straight up, the upper edge points to the north wall.
        self.assertLess(upper[4,-1,48,2],-.70)
        self.assertLess(upper[4,47,-1,0],-.70)

    def test_table_inlay_stays_in_its_rotated_frame(self):
        s=.31415
        v=np.array([[-s,0,s],[s,0,s],[s,0,-s],[-s,0,-s]])
        a=.36
        v[:,[0,2]]=v[:,[0,2]]@np.array([[np.cos(a),-np.sin(a)],[np.sin(a),np.cos(a)]])
        t=v[[[0,1,2],[0,2,3]]]+[36.,.26,13.]
        out,tints=courtyard_tables(t,np.zeros((2,4),'u1'))
        self.assertEqual(len(out),len(tints))
        cross=np.cross(out[:,1]-out[:,0],out[:,2]-out[:,0])
        self.assertTrue((cross[:,1]>0.).all())
        self.assertAlmostEqual(cross[:,1].sum()/2,4*s*s,places=5)
        np.testing.assert_allclose(out[:,:,1],.26,atol=1.e-5)

    def test_backing_corners_keep_full_precision(self):
        tri=np.array([[[.12477,0,-2.7],[.12518,0,-2.7],[.125,.2,-2.7]]],dtype='f')
        c=np.full((1,3,4),255,dtype='u1')
        [(info,stream,_)]=list(sorted_cells(tri,c,1))
        self.assertEqual(info,[1,0,0,0,0,3,1])
        np.testing.assert_array_equal(np.frombuffer(stream,'<f4',9),tri.ravel())

    def test_cell_stream_keeps_distinct_uv_corners(self):
        tri=np.array([[[0,0,0],[1,0,0],[0,1,0]]]*2,dtype='f')
        c=np.full((2,3,4),255,dtype='u1')
        uv=np.zeros((2,3,3),'<u2')
        uv[1,:,2]=1
        [(info,stream,_)]=list(sorted_cells(tri,c,4,uv))
        self.assertEqual(info[-2:], [6,2])
        self.assertEqual(len(stream),6*16+2*6)


    def test_gap_classifier_does_not_wrap_at_faces_or_between_cameras(self):
        from check_gaps import coverage
        # 4x4 faces. Last column, last row and next camera share no edge.
        p=np.array([1]*8+[2,3,3])
        pix=np.array([0,1,4,5,11,12,15,16,16,79,0])
        single,block=coverage(p,pix,4)
        self.assertEqual(np.flatnonzero(block).tolist(),[0])
        self.assertEqual(np.flatnonzero(single).tolist(),[5,7,8,9,10])

    def test_opaque_compaction_retains_winding_tint_and_last_order(self):
        from package import unique_opaque
        faces=np.array([[0,1,2],[0,2,1],[2,2,1],[3,4,5],[1,2,0],[2,3,4]],'<u2')
        np.testing.assert_array_equal(unique_opaque(faces),[1,3,4,5])
        np.testing.assert_array_equal(unique_opaque(faces,True),[3,4,5])
        a=np.array([[0.,0.,0.],[.2,.1,0.],[.13,.3,0.]])
        t=np.stack([a,a[[1,2,0]],a,a])
        color=np.full((4,3,4),147,'u1')
        color[-1,:,0]=201
        [(info,_,ids)]=list(sorted_cells(t,color,0))
        np.testing.assert_array_equal(ids,[2,3])
        self.assertEqual(info[-1],2)
        [(info,_,ids)]=list(sorted_cells(t,color,2))
        self.assertEqual(info[-1],4)

    def test_repaired_spray_and_adjacent_slots_do_not_bleed(self):
        from sheets import SMALL_PROPS,print_rect,print_uv,print_sheet
        from PIL import Image
        from pathlib import Path
        from tempfile import TemporaryDirectory
        slots=SMALL_PROPS['de_anubis']
        occupied=np.zeros((320,320),'i')
        with TemporaryDirectory() as folder:
            files={}
            for material,slot in slots.items():
                x,y,w,h=print_rect(slot,320)
                occupied[y:y+h,x:x+w]+=1
                outer=print_uv(np.array([[0,0],[1,1]]),slot,320)*320
                np.testing.assert_allclose(outer,[[x+8,y+8],[x+w-8,y+h-8]])
                ink=Image.new('RGBA',(18,18),(120,10,12,0 if material==17 else 255))
                ink.paste((120,10,12,255),(5,5,13,13))
                files[slot]=Path(folder)/(str(material)+'.png')
                ink.save(files[slot])
            self.assertTrue((occupied==1).all())
            strip=print_sheet(320,files,True)
            alpha=np.asarray(strip)[:,:,3]
            self.assertEqual(alpha[162,2],0)
            self.assertEqual(alpha[240,80],255)
            self.assertTrue((alpha[160:,160:]==255).all())

    def test_clip_roof_trim_keeps_texture_interpolation_and_different_sides(self):
        from sandstone import trim_outside
        # Last two columns are texture coordinates on an inclined edge.
        mesh=np.array([[[-1,0,0,0,0],[1,0,0,1,0],[1,1,0,1,1]]],dtype='f')
        a=trim_outside(mesh,0.,-1)
        b=trim_outside(mesh,0.,1)
        self.assertEqual((len(a),len(b)),(1,2))
        self.assertTrue((a[:,:,0]<=0).all() and (b[:,:,0]>=0).all())
        pieces=np.vstack([a,b])
        np.testing.assert_allclose(pieces[:,:,3],(pieces[:,:,0]+1)/2)
        np.testing.assert_allclose(pieces[:,:,4],pieces[:,:,1])
        u,v=(pieces[:,1:,:3]-pieces[:,:1,:3]).transpose(1,0,2)
        self.assertAlmostEqual(np.linalg.norm(np.cross(u,v),axis=1).sum(),2.)

    def test_insert_uv_cannot_wrap_into_a_different_frame(self):
        from sheets import PRINTS,print_uv,picture_material
        # Tiny out-of-range authoring noise should still address the edge.
        uv=np.array([[-.00001,0.],[1.,1.00001]])
        for slot in set(PRINTS.values()):
            result=print_uv(uv,slot,352)*352
            base=np.array([slot%2,slot//2])*176
            np.testing.assert_allclose(result-base,[[8,8],[168,168]])
        self.assertEqual(picture_material('picture_02.picture_02._02'),919)
        self.assertRaises(AssertionError,print_uv,np.array([[1.5,0]]),0,352)

    def test_enamel_notice_and_fall_warning_have_independent_bleed(self):
        from site_plates import board
        notice,fall=(np.asarray(board(512,kind)) for kind in [False,True])
        self.assertEqual(notice.shape,(512,512,3))
        for design in (notice,fall):
            np.testing.assert_array_equal(design[:,:44],design[:,-44:])
            self.assertGreater(design[:,44:-44].std(),40)
        self.assertGreater(notice[37,111,2],notice[37,111,0])
        self.assertLess(fall[37,111,2],fall[37,111,0])

    def test_roof_only_witness_is_retained_without_spreading(self):
        from seams import expand
        v=np.array([[0,0,0],[1,0,0],[0,1,0],[1,1,0],[2,1,0]],dtype='f')
        f=np.array([[0,1,2],[1,3,2],[1,4,3]],dtype='i')
        for mat in ['roofkit01_trim_01_base','stone_floor']:
            result=expand(v,f,np.array([1]),np.array([3]),mat)
            np.testing.assert_array_equal(result,f[[1]])
        result=expand(v,f,np.array([0,2]),np.array([2,3]),'roofkit01_trim_01_base')
        np.testing.assert_array_equal(result,f)

    def test_saved_observations_reject_wrong_geometry_or_face_order(self):
        from seams import witnesses
        from tempfile import TemporaryDirectory
        from pathlib import Path
        w=SimpleNamespace(id='test',rev='r',bin_hash='h',args=SimpleNamespace())
        with TemporaryDirectory() as path:
            folder=Path(path)
            def emit(delta,rev='r'):
                np.savez_compressed(folder/'test.npz',schema=1,rev=rev,render='h',parts=[[0,1,0,4,23]],
                                    deltas=delta,level=[2,3,1],extraFaces=2)
            emit([0,2,20])
            _,faces,grades,extra=witnesses(w,folder)
            np.testing.assert_array_equal(faces,[0,2,22])
            np.testing.assert_array_equal(grades,[2,3,1])
            self.assertEqual(extra,2)
            for delta,revision in [([0,2,20],'other'),([0,2,21],'r'),([0,0,2],'r')]:
                emit(delta,revision)
                self.assertRaises(AssertionError,witnesses,w,folder)


if __name__=='__main__':
    unittest.main()
