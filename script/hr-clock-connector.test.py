import importlib.util, pathlib, tempfile, unittest, argparse, os, json
from unittest.mock import patch
import sys
sys.dont_write_bytecode=True
spec=importlib.util.spec_from_file_location('hr_clock',pathlib.Path(__file__).with_name('hr-clock-connector.py'))
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
class ConnectorTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.file=pathlib.Path(self.temp.name)/'synthetic.csv'
        self.args=argparse.Namespace(file=str(self.file),encoding='utf-8-sig',delimiter=';',code_column='codigo',time_column='fecha_hora',direction_column='movimiento',in_value='Entrada',out_value='Salida',date_format='ymd')
    def tearDown(self):self.temp.cleanup()
    def test_canonical_id_preserves_leading_zero_and_matches_browser(self):
        self.file.write_text('\ufeffcodigo;fecha_hora;movimiento\n001;2026-12-01 08:00:00;Entrada',encoding='utf-8')
        rows=module.read_records(self.args);self.assertEqual(rows[0]['externalId'],'001|2026-12-01T11:00:00.000Z|in');self.assertEqual(rows[0]['code'],'001')
    def test_impossible_date_and_unknown_direction_rejected(self):
        for value in ['001;2026-02-30 08:00:00;Entrada','001;2026-12-01 08:00:00;Desconocida']:
            self.file.write_text('codigo;fecha_hora;movimiento\n'+value)
            with self.assertRaises(ValueError):module.read_records(self.args)
    def test_https_required_and_batching_replay(self):
        rows=[{'externalId':str(i),'code':'001','at':'2026-12-01T11:00:00.000Z','direction':'in'} for i in range(1001)]
        with patch.dict(os.environ,{'HR_CLOCK_URL':'http://example.invalid/api/hr/clock-ingest','HR_CLOCK_TOKEN':'x'*43}):
            with self.assertRaises(ValueError):module.send(rows)
        requests=[]
        class Response:
            def __init__(self,n):self.n=n
            def __enter__(self):return self
            def __exit__(self,*args):return None
            def read(self):return json.dumps({'inserted':self.n,'duplicates':0}).encode()
        class Opener:
            def open(self,req,**kwargs):
                data=json.loads(req.data);requests.append(req);return Response(len(data['records']))
        with patch.dict(os.environ,{'HR_CLOCK_URL':'https://example.invalid/api/hr/clock-ingest','HR_CLOCK_TOKEN':'x'*43}),patch.object(module.urllib.request,'build_opener',return_value=Opener()) as create:
            self.assertEqual(module.send(rows),{'inserted':1001,'duplicates':0});self.assertEqual(len(requests),2)
            redirect=create.call_args.args[-1]
            with self.assertRaises(ValueError):redirect.redirect_request(None,None,302,'',{},'https://another.invalid/')
        self.assertTrue(all(req.headers.get('Authorization')=='Bearer '+'x'*43 for req in requests))
if __name__=='__main__':unittest.main()
