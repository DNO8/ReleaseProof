import json,os,sys,subprocess,tempfile,pathlib
from playwright.sync_api import sync_playwright, expect
root=pathlib.Path(__file__).resolve().parents[1]
origin=sys.argv[1].rstrip('/')
if origin not in ('http://localhost:8800','http://localhost:8801'):
    raise SystemExit('Serve this checkout on http://localhost:8800 (or :8801).')
private=tempfile.TemporaryDirectory(prefix='releaseproof-team-')
tmp=pathlib.Path(private.name)
state=tmp/'pilot.state'
def cli(command,*args):
    r=subprocess.run(['node','tools/team.mjs',command,str(state),*map(str,args)],cwd=root,text=True,capture_output=True,timeout=100)
    if r.returncode: raise RuntimeError(command+' :: '+r.stderr)
    data=json.loads(r.stdout)
    print(command,{k:v for k,v in data.items() if k not in ['maintainer','reviewer']},flush=True)
    return data
cli('init')
with sync_playwright() as p:
  options={}
  if os.environ.get('CHROMIUM_PATH'): options['executable_path']=os.environ['CHROMIUM_PATH']
  if os.environ.get('RELEASEPROOF_TEST_PROXY'):
    options['proxy']={'server':os.environ['RELEASEPROOF_TEST_PROXY'],'bypass':'localhost,127.0.0.1'}
  b=p.chromium.launch(**options)
  sessions={}
  for role,width in [('maintainer',1440),('reviewer',390)]:
    ctx=b.new_context(viewport={'width':width,'height':844},has_touch=width<480,ignore_https_errors=True)
    page=ctx.new_page(); page.on('pageerror',lambda e:print('Browser error:',e,flush=True))
    cd=ctx.new_cdp_session(page)
    cd.send('WebAuthn.enable')
    cred=cd.send('WebAuthn.addVirtualAuthenticator',{'options':{'protocol':'ctap2','transport':'internal','hasResidentKey':True,'hasUserVerification':True,'isUserVerified':True,'automaticPresenceSimulation':True}})['authenticatorId']
    resp=page.goto(origin+'/review.html?role='+role,wait_until='domcontentloaded'); print(resp.status,page.title(),flush=True)
    page.locator('#enroll-team').click()
    try:expect(page.locator('#team-output')).to_be_visible(timeout=45000)
    except:print('Enroll status',role,page.locator('#team-status').inner_text(),flush=True);raise
    out=json.loads(page.locator('#team-output').input_value())
    path=tmp/(role+'.json');path.write_text(json.dumps(out))
    cli('wallet',role,path)
    sessions[role]=(ctx,page,cd,cred)
  signed={}
  def artifact(name, base):
    path=tmp/(name+'.wasm')
    section=name.encode()
    path.write_bytes((pathlib.Path(root)/'public/wasm'/base).read_bytes()+bytes([0,len(section)+1,len(section)])+section)
    return path
  a=artifact('releaseproof-example-v2-20261206','candidate.wasm')
  bpath=artifact('releaseproof-example-next-20261206','base.wasm')
  proposed=cli('prepare',origin,'--wasm',a)
  for role in ['maintainer','reviewer']:
    ctx,page,cd,cred=sessions[role]
    page.goto(proposed[role],wait_until='domcontentloaded')
    try:expect(page.locator('#review-connect')).to_be_enabled(timeout=25000)
    except:print('Prepare status',role,page.locator('#team-status').inner_text(),flush=True);raise
    assert page.locator('#review-hash').inner_text()==proposed['hash']
    page.locator('#review-connect').click()
    try:expect(page.locator('#review-sign')).to_be_enabled(timeout=25000)
    except:print('Connect status',role,page.locator('#team-status').inner_text(),flush=True);raise
    page.locator('#review-sign').click()
    try:expect(page.locator('#team-output')).to_be_visible(timeout=25000)
    except:print('Approval status',role,page.locator('#team-status').inner_text(),flush=True);raise
    cred_res=cd.send('WebAuthn.getCredentials',{'authenticatorId':cred})
    assert len(cred_res['credentials'])==1 and cred_res['credentials'][0]['signCount']>=1
    out=json.loads(page.locator('#team-output').input_value())
    path=tmp/(role+'-signed.json');path.write_text(json.dumps(out))
    signed[role]=path
    if role=='maintainer':assert cli('check',path)['version']==1
  verified=cli('submit',*signed.values())
  assert verified['version']==2 and verified['approvedWasm']==verified['installedWasm']==proposed['hash']
  next_p=cli('prepare',origin,'--wasm',bpath)
  assert next_p['target']==proposed['target'] and next_p['nonce']=='1' and next_p['activeHash']==proposed['hash']
  assert next_p['hash'] != proposed['hash']
  failure=subprocess.run(['node','tools/team.mjs','submit',str(state),*map(str,signed.values())],cwd=root,text=True,capture_output=True,timeout=35)
  assert failure.returncode and 'does not match' in failure.stderr,failure.stderr
  print('Old approvals do not authorize the new WASM',flush=True)
  ctx,page,cd,cred=sessions['maintainer']
  page.goto(next_p['maintainer'],wait_until='domcontentloaded')
  try:expect(page.locator('#review-connect')).to_be_enabled(timeout=25000)
  except:print('Next round:',page.locator('#team-status').inner_text(),flush=True);raise
  expect(page.locator('#review-active')).to_have_text(verified['installedWasm'],timeout=25000)
  page.locator('#review-connect').click()
  expect(page.locator('#review-sign')).to_be_enabled(timeout=25000)
  page.locator('#review-sign').click()
  expect(page.locator('#team-output')).to_be_visible(timeout=25000)
  path=tmp/'next-maintainer.json';path.write_text(page.locator('#team-output').input_value())
  blocked=cli('check',path)
  assert blocked['version']==2 and blocked['submitted']==False
  print('Verified v2 still needs both approvals for the next candidate',flush=True)
  for ctx,*_ in sessions.values():ctx.close()
  b.close()
print('Verified CLI → two independent browser profiles/authenticators → Testnet transaction and hash',flush=True)
