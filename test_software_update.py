import base64
import json
import unittest
from io import BytesIO
from unittest.mock import patch

import device_admin
import mobile_sync
import relay_sync
from test_relay_snapshot import synthetic_state

class Response(BytesIO):
    def __init__(self,data=b"",status=204):
        super().__init__(data)
        self.status=status

class SoftwareCapsuleTests(unittest.TestCase):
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
