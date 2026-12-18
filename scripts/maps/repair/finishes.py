"""Finish the restored pieces with the map's relief atlas, in linear RGB."""
import re
from collections import Counter
import numpy as np

# These are material numbers, never object numbers. The source layout is
# checked against the glTF as well as the exact bytes used for the survey.
YARD={
    51:('e5d9bf',255),52:('48646b',137),53:('435e66',137),55:('fff0c5',255),
    56:('4e686f',137),57:('5a694c',137),58:('48656b',137),62:('344b54',137),
    63:('36515b',137),66:('354c54',137),67:('233c46',137),68:('476167',137),
    69:('aaa399',93),70:('8b795f',94),71:('829ca0',90),74:('84796b',94),
    75:('6c8186',96),77:('a9a8a1',90),78:('b6ad9f',93),80:('704332',95),
    84:('694632',96),87:('836349',95),89:('c9c6ae',98),
    90:('9a907c',90),91:('747b70',93),93:('696450',95),94:('aba695',93),
    96:('4b4c46',98),99:('ad7e55',95),100:('b5b1a5',93),107:('556670',98),
    104:('ad895c',98),138:('63827f',97),
    109:('38535d',137),112:('958f7b',93),113:('c8c0b1',93),115:('925e3d',95),
    117:('575e60',98),119:('aa694e',91),122:('5b6667',98),123:('597478',97),
    124:('62584f',98),126:('d5c9b2',93),129:('aea99b',93),130:('46696d',137),
    140:('393e41',255),143:('664938',96),144:('969f9a',98),152:('6f7d81',98),
    153:('606463',98),154:('784c3d',96),155:('626868',98),156:('707875',98),
    157:('828884',98),158:('715a49',96),160:('6d7470',98),162:('c16c3d',255),
    175:('31524f',97),176:('435661',97),182:('777874',94),183:('726b63',94),
    187:('b88b6e',91),188:('a66342',91),189:('bbaa91',90),
    202:('426866',95),203:('635447',98),204:('936b49',95),205:('75543f',95),
    206:('a38c75',94),207:('a48b73',94),208:('836c4d',94),210:('54777b',97),
    211:('628889',97),212:('687e80',96),214:('c4af8d',95),215:('bbad96',90),
    216:('c1b196',90),217:('bca989',90),218:('a3ada2',90),219:('70917c',90),
    221:('bb9062',95),223:('798887',98),225:('b3aa96',93),226:('665143',95),
    228:('827961',93),229:('b47652',91),233:('7b807c',93),234:('9f9c91',93),
    251:('aea693',93),257:('836444',95),259:('78543c',95),
    264:('c66e32',97),267:('6f958f',97),268:('35494e',137),269:('d18b34',255),
    272:('5f6a6e',98),273:('4c575b',98),274:('977658',98),275:('354347',255),
    291:('765139',95),294:('386272',97),296:('e3ae34',97),303:('867a67',93),
    312:('c7bda7',93),315:('b4b2a4',93),319:('cc843b',97),321:('4c787c',97),
    322:('8f5540',97),323:('597372',97),324:('38686e',97),325:('447070',97),
    326:('5f7679',97),327:('8f7954',95),328:('a35039',97),329:('4d7b79',95),
    330:('36625f',95),331:('476e5f',95),332:('913b2c',95),333:('cac1ad',95),
    334:('466956',95),335:('dbded0',95),336:('3d6d65',97),337:('324241',98),
    338:('425354',98),339:('677e7c',97),340:('98634b',96),341:('4c686a',98),
    342:('8a5a3f',96),343:('35494c',98),347:('769499',93),348:('8f8170',94),
    349:('759393',97),350:('816352',96),351:('f7e5c6',255),352:('2e7561',97),
    354:('677170',98),355:('d8caa7',255),357:('b85032',97),358:('8d523b',96),
    360:('cc862e',97),362:('527674',97),364:('48565a',98),365:('2d444d',137),
    366:('d2c8ac',255),367:('346b66',97),368:('2d3739',98),369:('c56636',97),
    370:('2d454c',137),374:('182b32',137),375:('182b32',137),376:('22353a',137),
    377:('aa412f',255),378:('675a50',98),379:('524d43',98),380:('394144',255),
    381:('8c543b',96),382:('5b7874',98),384:('83674a',255),386:('77704c',255),
    387:('827355',255),391:('414342',255),392:('586965',96),393:('686d66',98),
    394:('b5782a',97),395:('b79169',95),396:('927452',95),397:('a48159',95),
    403:('aca899',93),404:('855f41',95),405:('916f52',95),412:('566461',98),
    415:('667778',98),416:('91573e',96),417:('727974',98),418:('57696b',98),
    419:('9aa8a2',98),421:('627577',98),422:('ab633d',97),423:('96765b',255),
    425:('a64633',97),433:('738384',98),434:('707876',98),435:('7f5943',95),
    441:('597c80',97),442:('507174',96),447:('354f59',137),449:('476670',137),450:('354d51',137),
    444:('58686c',98),445:('526669',98),446:('a3563d',91),451:('3d535b',98),461:('657578',98),
    159:('446167',98),222:('70665b',94),231:('bcb49d',93),458:('456368',98),
    163:('803e35',97),164:('407377',97),165:('2d4a53',137),166:('343834',255),
    167:('dfcf9c',255),168:('ffdda0',255),169:('9c3228',255),436:('9b6147',91),
    463:('414646',98),478:('a07349',95),479:('7a4e3b',96)
}
TOWER={
    26:('8e999d',98),31:('db9b31',97),35:('768287',96),37:('8a5540',97),
    38:('e0ac3f',97),52:('da922e',97),55:('9d5d39',97),58:('c8a16d',95),
    61:('e4a638',97),76:('76938f',98),82:('297189',97),85:('c8662a',97),
    106:('3f6270',97),146:('b1713c',97),170:('bd9561',95)
}

def rgb(hexcode):
    q=np.frombuffer(bytes.fromhex(hexcode),dtype='u1').astype('f')/255
    return np.rint(255*np.where(q<.04045,q/12.92,((q+.055)/1.055)**2.4)).clip(1,255).astype('u1')

def coating(code):
    return np.array([*rgb(code[0]),code[1]],'u1')

FITTINGS={
    'de_train':{92:('7a898d',98),95:('727577',98),264:('bf612a',97),265:('304b55',137),
                268:('374850',137),270:('2b3032',255),
                273:('515e64',98),350:('8b7c6c',96),354:('47595d',98),355:('737f7d',98),
                408:('637377',98),428:('776850',98)},
    'de_nuke':{402:('737f85',98),403:('626c72',98),463:('718785',98),485:('444b4e',98),486:('87594a',255),488:('343c44',98),545:('bac1bf',98)},
    'de_dust2':{66:('c49f6c',255),67:('60868b',255),68:('9b5642',255),139:('9a805e',255),
                140:('544f46',255),371:('73978e',255),425:('3c5159',255),426:('3a545c',255)},
    'de_anubis':{45:('96734b',95),193:('b16b4c',255)},
    'de_mirage':{328:('7a5438',95),137:('4d3829',95),84:('86745c',95),314:('2c3134',255)},
}
class Finishes:
    def __init__(self,w):
        self.w=w
        self.custom=YARD if w.id=='de_train' else TOWER if w.id=='de_vertigo' else {}
        self.tags={tag for layer in w.doc['extras']['atelier']['layers'] for tag in layer['tags']}
        self.modes={}
        for t in w.tiles:
            if t.kind!='base':continue
            for m in np.unique(t.mid):
                if m<0: continue
                a=t.rgba[t.faces[t.mid==m,0]]
                self.modes.setdefault(int(m),[]).append(a)
        self.modes={m:np.concatenate(v) for m,v in self.modes.items()}
        self.palette=np.array([self.pick(k) for k in range(len(w.names))])
    def pick(self,m):
        if m in FITTINGS.get(self.w.id,{}):return coating(FITTINGS[self.w.id][m])
        if m in self.custom: return coating(self.custom[m])
        if self.w.id=='de_anubis':
            marine={90:'54766f',92:'73543c',98:'3b504f',99:'875c42',101:'895b38',
                    271:'a57b50',295:'b08d78',297:'a07956',374:'956641',
                    383:'2c6b6a',384:'a84e33',404:'2f5756'}
            if m in marine:return coating((marine[m],255))
        if self.w.id=='de_nuke':
            if m in (57,304):return coating(('9eacad',98))
            if m in (91,92,366,412) or 435<=m<=445:
                return coating(('76888d' if m in (91,412,438,440,444) else 'a7b3b1',98))
        if self.w.id=='de_ancient' and m in (118,102,80):
            return coating({118:('66543b',95),102:('635f4d',92),80:('694e38',95)}[m])
        if self.w.id=='de_inferno':
            if m==195:return coating(('936538',98))
            if m in (846,847,848,849): return coating(('364c54',255))
            if m in (850,851): return coating(('557171' if m==850 else '617446',255))
            if m==312:return coating(('454b45',255))
            if m in (181,182,921,922):return coating(('b9ac92',93))
            if m==690:return coating(('4a5a51',255))
            if m in (288,289,773):return coating(('beaf97' if m!=288 else '837f6d',93))
            if m in (720,721,890):return coating(('b86943',255))
            if m in (816,817):return coating(('79563e' if m==816 else '505049',255))
        if self.w.id=='de_inferno' and m in (184,186,187,188,189):
            return coating(({184:'783331',186:'933c32',187:'3a3736',188:'303535',189:'3c3b38'}[m],255))
        if self.w.id=='de_cache':
            if m in range(308,314): return coating(('796f61',93))
            if m in range(401,406): return coating(('636662',97))
        name=self.w.leaves[m]
        old=self.modes.get(m)
        if old is not None:
            k=Counter(old[:,3]).most_common(1)[0][0]
            col=np.median(old[:,:3],axis=0).astype('u1')
            # Dust's portal shader owns these two slots outside the shared
            # finish table. Keep the stone courses and the inset tile bands.
            if self.w.id=='de_dust2' and m in (76,77,78,79):
                assert k==(40 if m in (76,77) else 41)
                return [*col,k]
            if k in self.tags and self.w.id!='de_train': return [*col,k]
        else:
            col=np.rint(rgb(bytes(self.w.plan[m].get('color',[142,138,130])).hex())*.9).astype('u1')
            k=255
        neutral=self.w.id in ('de_vertigo','de_train') and np.ptp(col.astype(float))<26
        for tests,tag,hue in [
            ('ladder|railing|handrail|safety|scaffold|railings',97,'de9e35'),
            ('concrete|plaster|step|stone|floor|paving|cement|stucco',93,'a49f92'),
            ('brick',91,'a8755f'),('metal|steel|vent|grille|industrial|pipe|chainlink|fence|wire|duct|iron|beam|joist|electr|fixture',98,'53656a'),
            ('brick|road|asphalt|ground|gravel',94,'7b776d'),
            ('roof|alumin|zinc',96,'7d8689'),('wood|ply|plank|timber|crate|bench|pallet|board',95,'a98258'),
            ('chair|plastic|barstool|fabric',255,'824e39'),('door|shutter|locker',97,'366b72'),
            ('barrel|canister|drum',97,'954e35'),('rubber|black|tire',255,'323434')]:
            if re.search(tests,name):
                return [*(rgb(hue) if neutral else col),tag if tag in self.tags else 255]
        return [*col,255]
    def renovate(self,patch):
        if not self.custom:return
        for t in self.w.tiles:
            if t.kind!='base':continue
            keep=np.ones(len(t.faces),bool)
            keep[patch.dropped(t)]=False
            sel=(t.mid>=0)&keep
            if not sel.any():continue
            # Only unassigned undercoat, except the passenger car glass.
            dst=t.rgba.copy()
            idx=t.faces[sel].ravel()
            m=t.mid[sel].repeat(3)
            tagged=(dst[idx,3]==255)
            if self.w.id=='de_train':
                tagged|=np.isin(m,[67,68,365,370,447,449,450])
                tagged&=~np.isin(m,[64,65,149,298,299,300,171])
            idx,m=idx[tagged],m[tagged]
            basis=self.palette[m]
            valid=(basis[:,3]!=255)|np.isin(m,list(self.custom))
            idx,m=idx[valid],m[valid]
            basis=basis[valid]
            if not len(idx):continue
            strength=(dst[idx,:3].mean(axis=1)/87).clip(.76,1.16)
            dst[idx,:3]=np.rint(basis[:,:3]*strength[:,None]).clip(0,255)
            dst[idx,3]=basis[:,3]
            if not np.array_equal(dst,t.rgba):patch.colors[t.i]=dst
