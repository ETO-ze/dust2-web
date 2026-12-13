"""Original material studies. Periods in metres, tint chips in sRGB.
Tag numbers come from the project's reviewed static surfaces. 'mix' is
deliberately bounded: source vertex lighting and landmark colours survive.
"""
from dataclasses import dataclass

@dataclass(frozen=True)
class Tile:
    tags: tuple
    kind: str
    period: tuple
    cells: tuple
    chip: str
    mix: float
    stain: str
    worn: float = .36

def tile(tags, kind, period, grid, chip, mix, stain, worn=.36):
    return Tile((tags,) if isinstance(tags,int) else tags, kind, period, grid, chip, mix, stain, worn)

BOOK = {
 'de_dust2': [
    tile((1,33),'ashlar',(2.56,2.24),(4,8),'ead0a6',.49,'a8784c'),
    tile((2,36,39),'cedar',(1.96,1.44),(1,8),'bc8b58',.55,'754a31'),
    tile(20,'tar',(2.8,2.8),(1,1),'737176',.67,'a18e74',.22),
    tile(21,'flags',(2.46,1.86),(3,4),'cbb79d',.42,'896b52'),
    tile(24,'sand',(2.64,2.64),(1,1),'dbb786',.62,'bf8656'),
    tile(34,'adobe',(2.4,1.96),(5,8),'cba57e',.47,'905b3e'),
 ],
 'de_mirage': [
    tile((90,119,120,121),'tadelakt',(2.8,2.8),(1,1),'e5c599',.31,'b18c6c',.31),
    tile((91,125,137),'ashlar',(2.4,2.16),(4,8),'d9bd96',.40,'9f7952'),
    tile(92,'travertine',(2.7,1.92),(3,4),'d9b58b',.43,'b67f4c'),
    tile(110,'courtyard',(2.0,2.0),(4,4),'c6ae92',.36,'846b55'),
    tile(99,'zellige',(1.64,1.64),(4,4),'bd9d77',.33,'336c6b',.75),
    tile(124,'tar',(2.4,2.4),(1,1),'80766c',.53,'b08a72'),
    tile(95,'cedar',(1.82,1.36),(1,8),'ac7748',.4,'7e543e'),
 ],
 'de_inferno': [
    tile(100,'linen',(1.44,1.44),(8,8),'942d23',.22,'efd7ad',.64),
    tile(90,'fresco',(2.4,2.4),(1,1),'dca26e',.15,'ebd4af',.64),
    tile(91,'clinker',(1.7,1.45),(5,10),'bd6747',.44,'ead6b7'),
    tile(92,'rubble',(2.6,1.8),(4,6),'c7b69c',.50,'977658'),
    tile(99,'setts',(1.76,1.44),(6,8),'afa395',.39,'715b46'),
    tile(101,'pantile',(1.74,1.84),(6,4),'b5643e',.56,'d79062'),
    tile(95,'walnut',(1.8,1.52),(1,8),'946546',.4,'633c26'),
    tile((93,103),'travertine',(2.16,1.28),(3,4),'d6c7b0',.36,'ab907b'),
 ],
 'de_nuke': [
    tile(104,'zinc',(1.28,1.18),(6,1),'7395a7',.12,'445566',.25),
    tile(96,'zinc',(2.4,2.72),(8,1),'9fbfd2',.23,'657986',.24),
    tile(97,'enamel',(2.38,2.74),(2,1),'6894ac',.32,'41728b'),
    tile(98,'brushed',(1.74,1.74),(1,1),'72869a',.38,'515e65'),
    tile(93,'epoxy',(2.72,2.72),(2,2),'9ea9b0',.27,'75868f'),
    tile(103,'cast',(2.88,2.84),(1,2),'b0bcc2',.29,'778385'),
    tile(94,'tar',(2.75,2.75),(1,1),'58616a',.57,'8f8d83'),
 ],
 'de_ancient': [
    tile(100,'canvas',(1.92,1.56),(1,1),'ab7539',.48,'615141',.62),
    tile(94,'lagoon',(3.1,3.1),(1,1),'4a796a',.89,'7daf99',.56),
    tile(103,'frieze',(1.90,.95),(4,2),'928d79',.48,'505e31',.7),
    tile(92,'jungle',(3.15,2.12),(3,4),'9e9f88',.34,'576736',.77),
    tile(99,'flagstone',(2.36,1.96),(3,4),'948e76',.36,'516038',.56),
    tile(90,'mineral',(2.31,2.31),(1,1),'c3c1a6',.19,'6d8050',.51),
    tile((95,101),'teak',(1.61,1.32),(1,6),'81705b',.32,'424733'),
 ],
 'de_anubis': [
    tile(94,'lagoon',(3.6,3.6),(1,1),'44898a',.89,'9cc7b1',.48),
    tile(92,'travertine',(3.39,2.2),(3,4),'e0b78a',.41,'b58854',.45),
    tile(91,'adobe',(2.16,2.04),(3,6),'c89167',.51,'8e6449'),
    tile(99,'flags',(2.76,2.18),(3,4),'dbbc93',.46,'96785b'),
    tile((90,103),'mineral',(2.62,2.62),(1,1),'efcba1',.28,'ba8e63'),
    tile(95,'cedar',(1.94,1.50),(1,6),'b48759',.48,'724b36'),
    tile(101,'pantile',(1.68,1.65),(6,4),'ac6b4d',.47,'e3b988'),
 ],
 'de_cache': [
    tile(90,'fresco',(2.3,2.3),(1,1),'a4afa5',.2,'a59775',.42),
    tile(91,'clinker',(2.24,1.96),(4,8),'bdbba7',.37,'75674f'),
    tile(99,'glaze',(1.68,1.68),(6,6),'83aba5',.21,'425c57'),
    tile((93,103),'cast',(3.04,2.56),(1,2),'969993',.39,'6a6d5b'),
    tile(100,'canvas',(1.64,1.48),(1,1),'6b7448',.45,'454431',.68),
    tile(96,'oxidized',(2.3,2.72),(10,1),'87a39a',.32,'984827',.68),
    tile((97,98),'enamel',(1.86,2.56),(2,1),'648776',.28,'90401e',.62),
    tile(95,'teak',(1.5,1.16),(1,6),'ae875f',.42,'704b31'),
 ],
 'de_train': [
    tile(90,'fresco',(2.34,2.34),(1,1),'cdbc9e',.23,'867968'),
    tile(91,'clinker',(1.95,1.52),(5,10),'b16c4d',.65,'e3c097',.48),
    tile((93,103),'cast',(2.9,2.8),(1,2),'959b9c',.46,'766d5b'),
    tile(94,'ballast',(1.24,1.24),(1,1),'6a6260',.55,'a37551'),
    tile(95,'walnut',(1.72,1.40),(1,8),'987355',.49,'523626'),
    tile((96,101),'oxidized',(2.28,2.6),(6,1),'788998',.45,'a55830',.68),
    tile(97,'boxcar',(2.32,1.50),(1,1),'527481',.30,'a94324',.68),
    tile(98,'brushed',(1.7,1.7),(1,1),'697583',.55,'9b502f'),
 ],
 'de_vertigo': [
    tile((93,103),'cast',(2.44,2.44),(1,2),'acb3b7',.36,'797b72'),
    tile(102,'gypsum',(2.44,2.44),(2,1),'e1daca',.33,'c2b5a6',.45),
    tile(95,'ply',(2.44,2.44),(2,1),'d4a268',.57,'916038'),
    tile(96,'deck',(1.8,2.4),(8,1),'7796aa',.46,'4b748e'),
    tile(97,'enamel',(1.88,2.4),(2,1),'6c8ca4',.38,'596574'),
    tile(98,'brushed',(1.86,1.86),(1,1),'778799',.47,'727789'),
    tile(91,'ashlar',(2.44,1.92),(4,8),'c1b8a3',.30,'897963'),
 ],
}
