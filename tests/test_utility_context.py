"""Replay scenario evidence checks. Run with py -3 tests/test_utility_context.py."""
import collections
import importlib
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"scripts"/"bots"))
u = importlib.import_module("learn-utility-context")

def fixture():
    data = {t: ({"thrower":[0,0,0], "ally":[5+min(t,80)*.04,0,0]}, {"opponent":[25,0,0]})
            for t in range(0,171)}
    return u.Round(3,0,170,10,"T",data,130,[(100,"thrower","flashbang")],[])

class UtilityContext(unittest.TestCase):
    def test_candidate_scope_and_height(self):
        c = u.context([0,0,0],{"a":[5,0,0],"above":[6,11,0],"leading":[17,0,0]},[20,0,0],False)
        self.assertEqual(c,{"near":"1","ahead":"2+","planted":"0"})

    def test_last_frame_only_and_missing_data(self):
        r=fixture()
        del r.frames[10]
        r.ticks=sorted(r.frames)
        r.frames[11][0]["ally"]=[999,0,0]
        self.assertEqual(r.sample(10),r.frames[9])
        self.assertEqual(r.sample(-1),({},{}))
        self.assertEqual(r.sample(171),({},{}))

    def test_opponent_and_future_only_affect_audit(self):
        r=fixture()
        a=u.situation(r,100,"thrower",[25,0,0],[])
        r.frames[100][1].clear()
        r.frames[140][0]["ally"]=[24,0,0]
        b=u.situation(r,100,"thrower",[25,0,0],[(105,"ally",[23,0,0]),(108,"thrower",[25,0,0])])
        self.assertEqual(a[0],b[0])
        self.assertNotEqual(a[1],b[1])
        self.assertNotEqual(a[2],b[2])
        self.assertTrue(b[2]["advance"] and b[2]["followThrow"])
        other_site=u.situation(r,100,"thrower",[25,0,0],[(105,"ally",[-23,0,0])])
        self.assertFalse(other_site[2]["followThrow"])

    def test_no_comparison_at_another_persons_position_or_during_release(self):
        r=fixture()
        tick=u.hold_for(r,100,"thrower",[0,0,0])
        self.assertEqual(tick,50)
        r.releases.append((50,"thrower","flashbang"))
        self.assertNotEqual(u.hold_for(r,100,"thrower",[0,0,0]),50)
        self.assertIsNone(u.hold_for(r,30,"thrower",[0,0,0]))
        self.assertIsNone(u.hold_for(r,105,"thrower",[30,0,0]))

    def test_fit_does_not_serialize_replay_future(self):
        r=fixture()
        p={"group":"T/flashbang","number":3,"tick":100,"holdTick":50,"player":"thrower",
           "positive":u.situation(r,100,"thrower",[25,0,0],[]),"negative":u.situation(r,50,"thrower",[25,0,0],[])}
        groups=u.counts([p])
        self.assertEqual(set(groups["T/flashbang"]["features"]),set(u.FEATURES))
        self.assertEqual(set(groups["T/flashbang"]),{"nThrow","nHold","features"})
        self.assertEqual(u.assess(groups,[p])["unsupported"],1)

    def test_registered_nine_maps_and_balanced_counts(self):
        maps=json.loads((ROOT/"server/data/utility-context.json").read_bytes())["maps"]
        self.assertEqual(len(maps),9)
        for key,m in maps.items():
            book=json.loads((ROOT/("server/data/team-rounds/"+key+".json")).read_bytes())
            self.assertEqual((m["source"],m["nav"]),(book["source"],book["nav"]))
            for group in m["groups"].values():
                self.assertEqual(group["nHold"],group["nThrow"])
                self.assertEqual(set(group["features"]),set(u.FEATURES))
                for buckets in group["features"].values():
                    self.assertEqual([sum(x) for x in zip(*buckets.values())],[group["nThrow"],group["nHold"]])

if __name__=="__main__":
    unittest.main()
