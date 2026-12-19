"""Extract only the authenticated regular files and directories in the capsule."""
import hashlib, json, os, pathlib, sys, tarfile
archive, capsule, destination = map(pathlib.Path, sys.argv[1:])
catalog = json.loads(capsule.read_text())['catalog']['entries']
expected = {}
for item in catalog:
    p = pathlib.PurePosixPath(item['name'])
    assert not p.is_absolute() and '..' not in p.parts and str(p) == item['name']
    assert item['kind'] in ('file', 'directory') and item['name'] not in expected
    expected[item['name']] = item
assert len(expected) <= 50000
seen, size = set(), 0
with tarfile.open(archive, 'r:gz') as source:
    for member in source:
        name = member.name.rstrip('/')
        assert name in expected and name not in seen
        seen.add(name)
        item = expected[name]
        target = destination / name
        assert not member.issym() and not member.islnk()
        if item['kind'] == 'directory':
            assert member.isdir()
            target.mkdir(mode=0o700, parents=True, exist_ok=True)
        else:
            assert member.isfile() and member.size == item['bytes'] and member.size >= 0
            size += member.size
            assert size <= 64 * 1024 * 1024
            target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            h = hashlib.sha256()
            with source.extractfile(member) as reader, os.fdopen(os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600), 'wb') as writer:
                while data := reader.read(1024 * 1024):
                    h.update(data)
                    writer.write(data)
            assert h.hexdigest() == item['sha256']
assert seen == set(expected)
