"""Audit the image root before any GHCR push."""
import sys, subprocess as sp, tarfile, hashlib
from pathlib import Path
service,arch=sys.argv[1:]
assert service in ('web','api') and arch in ('amd64','arm64')
loader='lib/ld-musl-'+dict(amd64='x86_64',arm64='aarch64')[arch]+'.so.1'
expected={loader}
if service=='web':
    expected.update(['usr/sbin/nginx','usr/lib/libz.so.1','usr/lib/libssl.so.3','usr/lib/libcrypto.so.3','usr/lib/libpcre2-8.so.0','etc/nginx/nginx.conf','etc/nginx/mime.types','etc/nginx/site.conf'])
    root='usr/share/nginx/html/'
else:
    expected.update(['usr/local/bin/node','usr/lib/libgcc_s.so.1','usr/lib/libstdc++.so.6'])
    root='app/'
cid=sp.check_output(['docker','create','--network','none','fobu-'+service+':check'],text=True).strip()
try:
    seen=set()
    with sp.Popen(['docker','export',cid],stdout=sp.PIPE) as proc:
        with tarfile.open(fileobj=proc.stdout,mode='r|*') as tar:
            for m in tar:
                if m.isdir():continue
                n=m.name.removeprefix('./')
                if n=='etc/mtab' and m.issym() and m.linkname=='/proc/mounts':continue
                if n in ['.dockerenv','etc/resolv.conf','etc/hosts','etc/hostname','dev/console'] and m.isfile() and m.size==0:continue
                if not m.isfile() or not (n.startswith(root) or n in expected):raise SystemExit('Unexpected runtime file '+n)
                seen.add(n)
                if n in (root+'LICENSE',root+'RUNTIME_NOTICES.txt',root+'THIRD_PARTY_NOTICES.txt'):
                    assert tar.extractfile(m).read()==Path(n[len(root):]).read_bytes()
                if n in expected:print(hashlib.sha256(tar.extractfile(m).read()).hexdigest(),n)
        assert proc.wait()==0
    assert expected<=seen
    assert {root+f for f in ('LICENSE','RUNTIME_NOTICES.txt','THIRD_PARTY_NOTICES.txt')}<=seen
    assert (root+'fobu-source.tar.gz' if service=='web' else root+'dist/data.trie') in seen
finally:
    sp.run(['docker','rm','-v',cid],check=True)
