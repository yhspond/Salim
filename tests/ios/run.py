"""아이폰 시뮬레이터(사파리)에서 앱을 확인. 맥 + Xcode 필요.
사용: python3 run.py --app 앱폴더 [--from 이전버전폴더]   (--from: 이전 버전으로 쓰다가 업데이트한 상황)"""
import argparse, http.server, json, os, re, shutil, subprocess, sys, threading, time
a = argparse.ArgumentParser(); a.add_argument('--app', required=True); a.add_argument('--from', dest='old')
a.add_argument('--device', default='iPhone 18 Pro Max'); a.add_argument('--out', default='shots'); a = a.parse_args()
HERE = os.path.dirname(os.path.abspath(__file__)); os.makedirs(a.out, exist_ok=True)
state = {'root': a.app}; results = []; done = threading.Event()

def sim(*args, **k): return subprocess.run(['xcrun', 'simctl', *args], capture_output=True, text=True, timeout=k.pop('timeout', 120), **k)

class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm'}
    def translate_path(self, p):
        p = p.split('?')[0].split('#')[0]
        root = HERE if p.startswith('/tests/ios/') else state['root']
        p = p.replace('/tests/ios/', '/', 1)
        return os.path.join(root, os.path.normpath('/' + p).lstrip('/')) + ('/' if p.endswith('/') else '')
    def end_headers(self): self.send_header('Cache-Control', 'max-age=600'); super().end_headers()  # GitHub Pages와 같게
    def log_message(self, *x): pass
    def do_POST(self):
        d = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if self.path == '/__log':
            results.append(d); print(('✅' if d['ok'] else '❌'), f"[{d['phase']}] {d['name']}", '—', d['info'], flush=True)
        elif self.path == '/__shot': sim('io', udid, 'screenshot', os.path.join(a.out, d['name'] + '.png'))
        elif self.path == '/__done': done.set()
        self.send_response(204); self.end_headers()

best = None
for rt, devs in json.loads(sim('list', 'devices', 'available', '-j').stdout)['devices'].items():
    m = re.search(r'iOS-(\d+)-(\d+)', rt)
    for d in devs:
        if m and 'Pro Max' in d['name']:
            key = (d['name'] == a.device, int(m[1]), int(m[2]), d['name'])
            if best is None or key > best[0]: best = (key, d['udid'])
key, udid = best
print(f'기기: {key[3]} / iOS {key[1]}.{key[2]}', flush=True)
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8765), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
sim('shutdown', udid); sim('erase', udid); sim('boot', udid); sim('bootstatus', udid, '-b', timeout=400)

def run(phase):
    done.clear(); sim('terminate', udid, 'com.apple.mobilesafari'); time.sleep(2)
    for n in range(3):
        try: r = sim('openurl', udid, f'http://localhost:8765/tests/ios/test.html?phase={phase}', timeout=90)
        except subprocess.TimeoutExpired: r = None
        if r and r.returncode == 0: break
        time.sleep(10)
    if not done.wait(180):
        results.append({'ok': False}); print(f'❌ [{phase}] 180초 안에 끝나지 않음', flush=True); sim('io', udid, 'screenshot', os.path.join(a.out, f'멈춤-{phase}.png'))

if a.old:
    state['root'] = a.old; print('— 이전 버전에서 사용 (참고용)', flush=True); run('pack')
    results = []; state['root'] = a.app; print('— 새 버전으로 업데이트', flush=True); run('reopen')
else:
    for p in ('pack', 'reopen', 'ocr'): run(p)
sim('shutdown', udid)
bad = [r for r in results if not r['ok']]
print(f'결과: {len(results) - len(bad)}개 통과, {len(bad)}개 실패'); sys.exit(bool(bad) or not results)
