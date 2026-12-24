from http.server import HTTPServer,BaseHTTPRequestHandler
from threading import Thread
from pathlib import Path
class Page(BaseHTTPRequestHandler):
 def do_GET(self):
  if self.path!='/':
   self.send_error(404)
   return
  self.send_response(200)
  self.send_header('Content-Type','text/html; charset=UTF-8')
  self.end_headers()
  self.wfile.write(Path("Executive.html").read_bytes())
server=HTTPServer(('127.0.0.1',0),Page)
url='http://127.0.0.1:%d/'%server.server_port
if __name__=='__main__':
 print(url,flush=True)
 server.serve_forever()
else:
 Thread(target=server.serve_forever,daemon=True).start()
