import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts/bots'))
from gunfight_context import sample_round, native_impacts

class GunfightContext(unittest.TestCase):
    def test_requires_matching_fire_victim_and_round(self):
        shots=[[100,'shot','player','ak47'],[106,'shot','player','ak47'],[170,'shot','player','ak47'],[199,'shot','player','usp']]
        state=[[0,0,0,0,0,0,100,None,1],[.25,0,0,0,0,0,100,None,1]]
        def sample(impacts):
            return list(sample_round({'player':state},shots,impacts,100,210,64,lambda gun:'rifle' if gun=='ak47' else 'pistol'))
        hit=lambda tick,who='opponent':(tick,'player','ak47',who,9.5,4)
        self.assertEqual(sample([hit(97),hit(110),hit(199),hit(215)]),[])
        self.assertEqual(sample([hit(100),hit(106,'other')]),[])
        rows=sample([hit(106)])
        self.assertEqual(len(rows),1);r=rows[0]
        self.assertEqual((r['bursts'],r['band'],r['slope'],r['pauses']),(2,'near','up',1000))
    def test_native_kill_uses_same_recent_live_snapshot_and_opposite_team(self):
        actor=[0,2,0,0,0,100];other=[0,5,4,0,0,100]
        row={'first':100,'last':150,'rate':64,'step':8,'players':{'1':{'side':'T','frames':[actor,actor]},'2':{'side':'CT','frames':[other,None]}},
             'events':[[108,'kill',1,'ak47',2],[135,'kill',1,'ak47',2],[163,'kill',1,'ak47',2]]}
        r=native_impacts(row,{'1':'player'},str);self.assertEqual(r,[(108,'player','ak47','2',5,3)])
        row['players']['2']['side']='T';self.assertEqual(native_impacts(row,{'1':'player'},str),[])
if __name__=='__main__':unittest.main()
