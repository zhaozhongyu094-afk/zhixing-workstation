"""Publish only raster files referenced by approved notes, committing the head last."""
import base64
import hashlib
import hmac
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import device_admin
import relay_sync
import wiki_images
from sources import RECORDS, wiki_packet

PART = 240 * 1024


def publish(cfg, notes, cache, send=relay_sync.upload):
    secret = hmac.digest(device_admin.decode(cfg["key"]), b"zhixing-images-key-v1", "sha256")
    key = base64.urlsafe_b64encode(secret).decode().rstrip("=")
    archive = wiki_images.image_pack(notes)
    revision = hashlib.sha256(archive).hexdigest()
    origin = hashlib.sha256(secret+cfg["url"].encode()).hexdigest()
    try:
        prior=json.loads(cache.read_text(encoding="utf8"))
    except (OSError,ValueError):
        prior={}
    if prior.get("origin")!=origin:
        prior={}
    if prior.get("revision")==revision:
        return
    slot="b" if prior.get("slot")=="a" else "a"
    chunks=[hashlib.sha256(archive[i:i+PART]).hexdigest() for i in range(0,len(archive),PART)]
    def upload(index):
        raw=archive[index*PART:(index+1)*PART]
        box=relay_sync.encrypt(raw,key,("zx-images/"+chunks[index]).encode())
        send(cfg,"images&part="+slot+"-"+str(index),box)
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(upload,range(len(chunks))))
    head=dict(schema=1,revision=revision,size=len(archive),slot=slot,chunks=chunks)
    send(cfg,"images&part=head",relay_sync.encrypt(relay_sync.dump(head),key,b"zx-images/head"))
    tmp=cache.with_suffix(".tmp")
    tmp.write_text(json.dumps(dict(origin=origin,revision=revision,slot=slot)),encoding="utf8")
    tmp.replace(cache)


def worker():
    import time
    while True:
        try:
            if "images" in relay_sync.study_permissions().get("allGroups",()):
                cfg=relay_sync.read_json(relay_sync.CONFIG)
                if cfg.get("enabled") is True:
                    publish(cfg,wiki_packet()["documents"],RECORDS/"mobile-images-head.json")
        except (Exception,):
            pass  # Network and local source failures retain the last committed edition.
        time.sleep(180)
