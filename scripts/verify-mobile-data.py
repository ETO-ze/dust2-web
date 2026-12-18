"""Check each signed path and raw asset inside an APK made with prepare-mobile-cache."""
from pathlib import Path
import gzip,hashlib,json,sys,zipfile

def verify(apk:Path):
    count=0
    with zipfile.ZipFile(apk) as package:
        names=set(package.namelist())
        assert len(names)==len(package.namelist())
        assert not any(name.endswith(('guest-invite.txt','.dem','.p12','.key','.jks','.env','.pem')) for name in names)
        files={}; lengths={}
        for line in package.read('assets/mobile-cache/routes.tsv').decode('utf8').splitlines():
            url,source,length=line.split('\t')
            assert 0<int(length)<=128*1024**2 and lengths.setdefault(source,int(length))==int(length)
            assert url.startswith('/perf/') and url not in files and '..' not in url
            assert url.startswith('/perf/equipment/objects/') or '?v=' in url
            digest=source.split('.')[0]
            if '?v=' in url:
                version=url.rsplit('?v=',1)[1]
                assert len(version) in (12,64) and digest.startswith(version)
            else:
                assert url.split('/')[-1]==source.removesuffix('.dpack')
            files[url]=source
        for file in set(files.values()):
            data=package.read('assets/mobile-cache/'+file)
            if file.endswith('.dpack'):data=gzip.decompress(data)
            assert len(data)==lengths[file] and hashlib.sha256(data).hexdigest()==file.split('.')[0],file
            count+=len(data)
        bundle=json.loads(package.read('assets/bundle-manifest.json'))
        for item in bundle['files']:
            data=package.read('assets/'+item['path'])
            assert item['bytes']==len(data) and item['sha256']==hashlib.sha256(data).hexdigest()
        maps={url.split('/')[3] for url in files if url.startswith('/perf/maps/')}
        assert len(maps)==9
    with apk.open('rb') as src:digest=hashlib.file_digest(src,'sha256').hexdigest()
    return dict(bytes=apk.stat().st_size,sha256=digest,objects=len(set(files.values())),aliases=len(files),rawBytes=count,
                maps=len(maps),interface=len(bundle['files']),client=bundle['clientBuild'])

if __name__=='__main__':
    if not __debug__:raise RuntimeError('Run without Python optimization')
    print(json.dumps(verify(Path(sys.argv[1]))))
