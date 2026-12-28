"""Optional integration test. Run at the root of the extracted archive with Python 3.11+, mcp and Node 24."""
import asyncio, os, subprocess, tempfile, shutil
from pathlib import Path
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from httpx import AsyncClient
async def test(model=False):
 with tempfile.TemporaryDirectory() as where:
  root=Path(__file__).resolve().parent
  for item in ['s1.mjs','s1-weights.json','engine.mjs','start.mjs','index.html','site/tests/storage.mjs',*['site/drizzle/'+p.name for p in (root/'site/drizzle').glob('*.sql')]]:
   path=Path(where)/item
   path.parent.mkdir(exist_ok=True,parents=True)
   shutil.copyfile(root/item,path)
  proc=subprocess.Popen(['node','start.mjs']+(['--s1'] if model else []),cwd=where,env={**os.environ,'PORT':'18313'},stdout=subprocess.PIPE)
  try:
   assert '18313' in proc.stdout.readline().decode()
   async with AsyncClient(base_url='http://127.0.0.1:18313',trust_env=False,timeout=10) as client:
    r=await client.post('/api/lab',headers={'x-realty-demo':'1'},json={'action':'start','question':'近五年房價指數怎麼變？','nonce':'q5-demonstration'})
    assert r.status_code==200,r.text
    task=r.json()['active']['task_id']
    async with streamable_http_client('http://127.0.0.1:18313/mcp',http_client=client,terminate_on_close=False) as streams:
     reader,writer=streams[0],streams[1]
     async with ClientSession(reader,writer) as session:
      await session.initialize()
      tools=[tool.name for tool in (await session.list_tools()).tools]
      assert tools==['demo_capabilities','task_status']
      state=await session.call_tool('task_status',{'task_id':task})
      sc=getattr(state,'structuredContent',None) or state.structured_content
      assert sc['state']=='TASK_STATE_INPUT_REQUIRED'
      assert sc['quota']=='held'
      resolved=await client.post('/api/lab',headers={'x-realty-demo':'1'},json={'action':'resume','task':task,'area':'台北市'})
      assert resolved.status_code==200
      done=await session.call_tool('task_status',{'task_id':task})
      dc=getattr(done,'structuredContent',None) or done.structured_content
      assert dc['state']=='TASK_STATE_COMPLETED'
      assert dc['quota']=='charged'
      denied=await session.call_tool('write_knowledge',{})
      assert getattr(denied,'isError',None) or getattr(denied,'is_error',False)
      note=await client.post('/api/lab',headers={'x-realty-demo':'1'},json={'action':'start','question':'高雄市房價與購屋補貼的關係','nonce':'s1-verified'})
      assert note.json()['active']['kind']==('policy' if model else 'trend')
      check=await client.post('/api/lab',headers={'x-realty-demo':'1'},json={'action':'start','question':'屋主聯絡方式與政策','nonce':'acl-verified'})
      assert check.json()['active']['state']=='BLOCKED'
      print('model enabled',model)
      print('PASS MCP SDK using Streamable HTTP',tools,task,'input required → completed · charged once · write denied')
  finally:
   proc.terminate();proc.wait(timeout=10)
if __name__=='__main__':
 asyncio.run(test())
 asyncio.run(test(True))
