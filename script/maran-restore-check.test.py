#!/usr/bin/env python3
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest

spec=importlib.util.spec_from_file_location('restore_check',Path(__file__).with_name('maran-restore-check.py'))
restore=importlib.util.module_from_spec(spec);spec.loader.exec_module(restore)

class FileRestoreTests(unittest.TestCase):
    def archive(self,root,kind='regular',name='private/document.bin'):
        filename=root/'files.tar.gz'
        with tarfile.open(filename,'w:gz') as stream:
            d=tarfile.TarInfo('private');d.type=tarfile.DIRTYPE;d.mode=0o700;stream.addfile(d)
            f=tarfile.TarInfo(name);f.mode=0o600
            if kind=='symlink': f.type=tarfile.SYMTYPE;f.linkname='/tmp/outside';stream.addfile(f)
            else:
                f.size=3;stream.addfile(f,io.BytesIO(b'abc'))
        entries=[{'name':'private','kind':'directory','bytes':0,'mode':0o700,'modified':1000},
            {'name':'private/document.bin','kind':'file','bytes':3,'mode':0o600,'modified':1000,'sha256':hashlib.sha256(b'abc').hexdigest()}]
        return filename,{'entries':entries}
    def test_files_and_modes_are_restored_and_rehashed(self):
        with tempfile.TemporaryDirectory(prefix='maran-restore-python-') as d:
            root=Path(d);archive,c=self.archive(root)
            restore.extract_files(archive,root/'restored',c);restore.check_files(root/'restored',c)
            self.assertEqual((root/'restored/private/document.bin').read_bytes(),b'abc')
    def test_links_and_parent_traversal_are_rejected(self):
        for kind,name in [('symlink','private/document.bin'),('regular','../outside')]:
            with self.subTest(kind=kind),tempfile.TemporaryDirectory(prefix='maran-restore-python-') as d:
                root=Path(d);archive,c=self.archive(root,kind,name)
                with self.assertRaises(restore.RestoreFailure): restore.extract_files(archive,root/'restored',c)
                self.assertFalse((root/'outside').exists())
    def test_hash_mismatch_is_not_accepted(self):
        with tempfile.TemporaryDirectory(prefix='maran-restore-python-') as d:
            root=Path(d);archive,c=self.archive(root);c['entries'][1]['sha256']='0'*64
            with self.assertRaisesRegex(restore.RestoreFailure,'FILE_HASH_MISMATCH'):restore.extract_files(archive,root/'restored',c)

if __name__=='__main__':unittest.main()
