"""Small local intent classifier for the S1 language experiment. No user data."""
from collections import Counter
from pathlib import Path
import json, math
examples={
'trend':['房價走勢','價格變化','房價指數怎麼變','歷年房價比較','近五年房價','指數上升多少','近期房市如何','住宅價格趨勢','各年指數變化','歷史房價差多少','這幾年房價漲了多少'],
'policy':['期間的購屋補貼','住宅補貼效果','首購補助和房價','房價受什麼政策影響','政府政策與指數','房價走勢與調控措施','住宅政策影響房價','房市政策有哪些','購屋新制與房價','首購利息補貼','打房措施如何影響房市','房價與購屋補貼的關係']}
def features(s):
 s=s.replace('臺','台').replace(' ','')
 return [s[i:i+n] for n in (1,2) for i in range(len(s)-n+1)]
def make():
 c={k:Counter(w for s in rows for w in features(s)) for k,rows in examples.items()}
 vocab=set(c['policy'])|set(c['trend'])
 def prob(label,w):
  return (c[label][w]+1)/(sum(c[label].values())+len(vocab))
 return {'model':'char-nb-v1','weights':{w:round(math.log(prob('policy',w)/prob('trend',w)),6) for w in sorted(vocab)},'threshold':1.25}
def predict(model,s):
 score=sum(model['weights'].get(w,0) for w in features(s))
 return ('policy' if score>=model['threshold'] else 'trend' if score<=-model['threshold'] else 'abstain'),round(score,3)
if __name__=='__main__':
 model=make()
 for q in ['台北市房價近五年的走勢','高雄市房價與購屋補貼的關係','查首購補助對房價的作用','新北市歷年指數比較','其他問題']:
  print(q,predict(model,q))
 assert predict(model,'台北市房價近五年的走勢')[0]=='trend'
 assert predict(model,'高雄市房價與購屋補貼的關係')[0]=='policy'
 Path('s1-weights.json').write_text(json.dumps(model,ensure_ascii=False,indent=2),encoding='utf-8')
