"""Protect the workstation's publisher configuration with current-user Windows DPAPI."""
import base64
import ctypes
import json
import os
import tempfile
from ctypes import wintypes
from pathlib import Path

FORMAT = "zhixing-windows-owner-v2"

class Blob(ctypes.Structure):
    _fields_=[("cbData",wintypes.DWORD),("pbData",ctypes.POINTER(ctypes.c_ubyte))]

def transform(raw, decrypt=False):
    source=(ctypes.c_ubyte*len(raw)).from_buffer_copy(raw)
    data=Blob(len(raw),source)
    result=Blob()
    crypt=ctypes.WinDLL("crypt32",use_last_error=True)
    kernel=ctypes.WinDLL("kernel32",use_last_error=True)
    fn=crypt.CryptUnprotectData if decrypt else crypt.CryptProtectData
    fn.argtypes=[ctypes.POINTER(Blob),ctypes.c_void_p,ctypes.c_void_p,ctypes.c_void_p,
                 ctypes.c_void_p,wintypes.DWORD,ctypes.POINTER(Blob)]
    fn.restype=wintypes.BOOL
    if not fn(ctypes.byref(data),None,None,None,None,1,ctypes.byref(result)):
        raise OSError("Windows 无法读取此电脑的发布凭据")
    try:return ctypes.string_at(result.pbData,result.cbData)
    finally:
        kernel.LocalFree.argtypes=[ctypes.c_void_p]
        kernel.LocalFree.restype=ctypes.c_void_p
        kernel.LocalFree(result.pbData)

def unpack(obj):
    if not isinstance(obj,dict) or obj.get("format")!=FORMAT:return obj
    return json.loads(transform(base64.b64decode(obj["protected"],validate=True),decrypt=True))

def write(path,config,protect=True):
    raw=json.dumps(config,ensure_ascii=False,separators=(",",":")).encode()
    if protect:
        sealed=transform(raw)
        if transform(sealed,decrypt=True)!=raw:raise ValueError("发布凭据的本机回读不一致")
        raw=json.dumps({"format":FORMAT,"protected":base64.b64encode(sealed).decode()}).encode()
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
        pending=Path(f.name)
        try:f.write(raw);f.flush();os.fsync(f.fileno())
        except BaseException:
            f.close();pending.unlink(missing_ok=True);raise
    try:os.replace(pending,path)
    finally:pending.unlink(missing_ok=True)
