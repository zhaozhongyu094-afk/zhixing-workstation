"""The personal workspace has its own revisions and receipts, separate from the daily diary."""
import json
import re
import uuid
from contextlib import closing
from datetime import date

import finals_plan

NOTE = re.compile(r"note:(?:[0-9]{1,18}|[a-f0-9-]{36})")
REVIEW = re.compile(r"review:([0-9]{4}-[0-9]{4}-[12])/([a-z0-9][a-z0-9:_-]{0,79})")


def valid(ident,text):
    if not isinstance(ident,str) or (text is not None and (not isinstance(text,str) or len(text)>4000)):
        raise ValueError()
    value=json.loads(text) if text is not None else None
    if NOTE.fullmatch(ident):
        if value is None:return
        if not isinstance(value,dict) or set(value)-{"title","done","due","focusDay","itemDomain","itemId","itemTitle"}:
            raise ValueError()
        if not isinstance(value.get("title"),str) or not value["title"].strip() or len(value["title"])>500 or type(value.get("done")) is not bool:
            raise ValueError()
        for name in ("due","focusDay"):
            if value.get(name) and date.fromisoformat(value[name]).isoformat()!=value[name]:raise ValueError()
        if value.get("itemDomain","") not in ("","events","activities","tasks","unscheduled"):raise ValueError()
        if any(not isinstance(v,str) or len(v)>500 for k,v in value.items() if k!="done"):raise ValueError()
    elif REVIEW.fullmatch(ident):
        if type(value) is not bool:raise ValueError()
    elif ident=="focus":
        if not isinstance(value,dict) or set(value)!={"until","duration","focusCount","finished"}:raise ValueError()
        if any(type(value[k]) is not int for k in ("until","duration","focusCount")) or type(value["finished"]) is not bool:raise ValueError()
        if not 0<=value["until"]<=32503680000000 or not 0<value["duration"]<=86400 or not 0<=value["focusCount"]<2147483647:raise ValueError()
    else:raise ValueError()


class Workspace:
    namespace="workspace"

    def __init__(self,cache):
        self.cache=cache

    def database(self):
        db=finals_plan.database(self.cache)
        db.executescript("""
          CREATE TABLE IF NOT EXISTS workspace_rows (id TEXT PRIMARY KEY,rev INTEGER NOT NULL,content TEXT);
          CREATE TABLE IF NOT EXISTS workspace_receipts (op TEXT PRIMARY KEY, request TEXT NOT NULL, receipt TEXT NOT NULL);
          INSERT OR IGNORE INTO workspace_rows SELECT 'review:'||term||'/'||id,1,'true' FROM reviewed_subjects;
        """)
        return db

    @staticmethod
    def row(db,key):
        row=db.execute("SELECT rev,content FROM workspace_rows WHERE id=?",(key,)).fetchone()
        return dict(id=key,rev=row[0],text=row[1]) if row else None

    def show(self,key="workspace"):
        with closing(self.database()) as db:
            return dict(schemaVersion=1,date="workspace",cards=[],entries=[dict(id=i,rev=r,text=t)
                for i,r,t in db.execute("SELECT id,rev,content FROM workspace_rows ORDER BY id")])

    def apply(self,op):
        try:
            if set(op)!={"schemaVersion","date","opId","type","baseRev","itemId","text"} or type(op["schemaVersion"]) is not int or op["schemaVersion"]!=1 or op["date"]!="workspace" or op["type"]!="work.set":raise ValueError()
            if str(uuid.UUID(op["opId"],version=4))!=op["opId"] or type(op["baseRev"]) is not int or op["baseRev"]<0:raise ValueError()
            key=op["itemId"];text=op["text"];valid(key,text)
        except (KeyError,ValueError,TypeError,AttributeError,OverflowError):
            return {"status":"rejected"}
        import hashlib
        digest=hashlib.sha256(json.dumps(op,sort_keys=True).encode()).hexdigest()
        with closing(self.database()) as db,db:
            db.execute("BEGIN IMMEDIATE")
            old=db.execute("SELECT request,receipt FROM workspace_receipts WHERE op=?",(op["opId"],)).fetchone()
            if old:
                return json.loads(old[1]) if old[0]==digest else {"status":"rejected","reason":"opId-reused"}
            current=self.row(db,key);rev=current["rev"] if current else 0
            match=REVIEW.fullmatch(key)
            if rev!=op["baseRev"]:
                result=dict(status="conflict",current=current,currentRev=rev)
            elif match and not self.active(db,*match.groups()):
                result=dict(status="rejected",current=current,currentRev=rev)
            else:
                if match:
                    term,subject=match.groups()
                    if json.loads(text):db.execute("INSERT OR IGNORE INTO reviewed_subjects VALUES(?,?)",(term,subject))
                    else:db.execute("DELETE FROM reviewed_subjects WHERE term=? AND id=?",(term,subject))
                db.execute("INSERT OR REPLACE INTO workspace_rows VALUES(?,?,?)",(key,rev+1,text))
                result=dict(status="applied",rev=rev+1,current=self.row(db,key))
            db.execute("INSERT INTO workspace_receipts VALUES(?,?,?)",(op["opId"],digest,json.dumps(result,ensure_ascii=False)))
            return result

    @staticmethod
    def active(db,term,subject):
        head=db.execute("SELECT body FROM finals_cache WHERE singleton=1").fetchone()
        packet=json.loads(head[0]) if head else {}
        return packet.get("term")==term and any(r["id"]==subject and r["status"]=="active" for r in packet["subjects"])
