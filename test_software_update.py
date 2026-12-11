import base64
import json
import hashlib
import tempfile
from pathlib import Path
import unittest
from io import BytesIO
from unittest.mock import patch

import device_admin
import mobile_sync
import relay_sync
import release_updates
from test_relay_snapshot import synthetic_state

class Response(BytesIO):
    def __init__(self,data=b"",status=204):
        super().__init__(data)
        self.status=status

class SoftwareCapsuleTests(unittest.TestCase):
    def test_apk_embedding_limit_in_verified_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory=Path(tmp)
            (directory/"release.json").write_bytes(b"{}")
            apk=directory/"android-33.apk"
            for size in (266240,266241):
                with self.subTest(size=size):
                    data=b"t"*size
                    apk.write_bytes(data)
                    entry={"file":apk.name,"size":size,"sha256":hashlib.sha256(data).hexdigest()}
                    with patch.object(release_updates,"verify_manifest",return_value={"android":entry,"build":33}):
                        capsule=release_updates.mobile_capsule(directory)
                    self.assertEqual(capsule["manifest"],"{}")
                    self.assertEqual("apk" in capsule,size==266240)
                    if "apk" in capsule:
                        self.assertEqual(base64.b64decode(capsule["apk"]),data)
                    else:
                        with patch.object(relay_sync,"read_json",return_value={"enabled":True}), \
                             patch.object(relay_sync,"mobile_capsule",return_value=capsule),patch.object(relay_sync,"build_opener") as network:
                            with self.assertRaisesRegex(ValueError,"没有可发布的签名 APK"):
                                relay_sync.publish_software(directory)
                            network.assert_not_called()

    def test_preflight_both_wire_body_lengths_before_first_write(self):
        key=base64.urlsafe_b64encode(bytes(range(32))).decode().rstrip("=")
        cfg={"enabled":True,"url":"https://sync.nolansage.online/api/zhixing","readToken":"test-read",
             "writeToken":"test-write","key":key}
        previous=relay_sync.encrypt(b'{"version":1}',key)
        for release_len,upgrade_len in ((524288,524288),(524289,524288),(524288,524289)):
            with self.subTest(release=release_len,upgrade=upgrade_len):
                capsule={"manifest":"","apk":"YQ=="}
                capsule["manifest"]="x"*(release_len-len(relay_sync.dump(capsule)))
                # Isolate the two limits. Each sample is valid JSON with exactly the requested wire length.
                upgrade=previous+b" "*(upgrade_len-len(previous))
                sent=[]
                def peer(request,timeout):
                    if request.get_method()=="GET":return Response(previous,200)
                    sent.append((request.full_url.split("op=")[-1],len(request.data)))
                    return Response()
                with patch.object(relay_sync,"read_json",return_value=cfg),patch.object(relay_sync,"mobile_capsule",return_value=capsule), \
                     patch.object(relay_sync,"encrypt",return_value=upgrade),patch.object(relay_sync,"build_opener") as build,patch.object(device_admin,"post") as admin:
                    build.return_value.open.side_effect=peer
                    if max(release_len,upgrade_len)>524288:
                        with self.assertRaisesRegex(ValueError,"524289"):relay_sync.publish_software()
                        self.assertEqual(sent,[])
                        admin.assert_not_called()
                    else:
                        relay_sync.publish_software()
                        self.assertEqual(sent,[("release",524288),("upgrade",524288)])
                        admin.assert_called_once_with(cfg,{"action":"cutover"})

    def test_real_encryption_of_old_cache_can_prevent_both_publications(self):
        key=base64.urlsafe_b64encode(bytes(range(32))).decode().rstrip("=")
        cfg={"enabled":True,"url":"https://sync.nolansage.online/api/zhixing","readToken":"test-read",
             "writeToken":"test-write","key":key}
        old={"summary":"a"*300000}
        previous=relay_sync.encrypt(relay_sync.dump(old),key)
        capsule={"manifest":"s","apk":"A"*120000}
        self.assertLessEqual(len(previous),relay_sync.LIMIT)
        self.assertLess(len(relay_sync.dump(capsule)),relay_sync.LIMIT)
        self.assertGreater(len(relay_sync.encrypt(relay_sync.dump(dict(old,softwareUpdate=capsule)),key)),relay_sync.LIMIT)
        with patch.object(relay_sync,"read_json",return_value=cfg),patch.object(relay_sync,"mobile_capsule",return_value=capsule), \
             patch.object(relay_sync,"build_opener") as build,patch.object(relay_sync,"upload") as send,patch.object(device_admin,"post") as admin:
            build.return_value.open.return_value=Response(previous,200)
            with self.assertRaisesRegex(ValueError,"upgrade"):relay_sync.publish_software()
            send.assert_not_called()
            admin.assert_not_called()

    def test_content_and_software_versions_are_independent(self):
        phone=mobile_sync.phone_data(synthetic_state())
        phone["softwareUpdate"]={"apk":"PRIVATE_UNVERIFIED_FILE"}
        with patch.object(relay_sync,"mobile_capsule",side_effect=AssertionError("unexpected release read")):
            cloud=relay_sync.cloud_snapshot(phone)
        self.assertNotIn("softwareUpdate",cloud)
        self.assertEqual(len(cloud["events"]),3)

    def test_legacy_bridge_preserves_already_released_data_and_uses_signed_channel(self):
        key=base64.urlsafe_b64encode(bytes(range(32))).decode().rstrip("=")
        cfg={"enabled":True,"url":"https://sync.nolansage.online/api/zhixing","readToken":"test-read",
             "writeToken":"test-write","key":key}
        original=relay_sync.cloud_snapshot(mobile_sync.phone_data(synthetic_state()))
        capsule={"manifest":"test-manifest","apk":"YWJj"}
        requests=[]
        def peer(request,timeout):
            requests.append(request)
            if request.get_method()=="GET":
                return Response(relay_sync.encrypt(relay_sync.dump(original),key),200)
            return Response()
        with patch.object(relay_sync,"read_json",return_value=cfg),patch.object(relay_sync,"mobile_capsule",return_value=capsule),patch.object(relay_sync,"build_opener") as build,patch.object(device_admin,"post") as admin:
            build.return_value.open.side_effect=peer
            relay_sync.publish_software()
        self.assertEqual([r.full_url.split("?")[-1] for r in requests[1:]],["op=release","op=upgrade"])
        self.assertEqual(json.loads(requests[1].data),capsule)
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        e=json.loads(requests[2].data)
        plain=json.loads(AESGCM(device_admin.decode(key)).decrypt(device_admin.decode(e["nonce"]),device_admin.decode(e["ciphertext"]),relay_sync.AAD))
        self.assertEqual(plain.pop("softwareUpdate"),capsule)
        self.assertEqual(plain,original)
        admin.assert_called_once_with(cfg,{"action":"cutover"})
