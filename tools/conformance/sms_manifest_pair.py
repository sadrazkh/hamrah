"""Check two local merged Android manifests without inspecting installer state."""
import argparse
import json
from pathlib import Path
import sys
from xml.etree import ElementTree as ET


LIMIT = 256 * 1024
ANDROID = "{http://schemas.android.com/apk/res/android}"
PACKAGE = "app.hamrah.guest"
RECEIVER = "hamrah.bank.DebitReceiver"
SMS_ACTION = "android.provider.Telephony.SMS_RECEIVED"
SMS_PERMISSIONS = {
    "android.permission." + name for name in
    ("RECEIVE_SMS", "READ_SMS", "SEND_SMS", "WRITE_SMS", "RECEIVE_MMS",
     "RECEIVE_WAP_PUSH", "BROADCAST_SMS", "BROADCAST_WAP_PUSH")
}


def parse(source):
    if len(source) > LIMIT or "<!" in source:
        raise ValueError("Invalid manifest")
    try:
        manifest = ET.fromstring(source)
    except ET.ParseError:
        raise ValueError("Invalid manifest") from None
    if manifest.tag != "manifest" or len(manifest.findall("application")) != 1:
        raise ValueError("Invalid manifest")
    return manifest


def actions(receiver):
    return {node.get(ANDROID + "name") for node in receiver.findall("intent-filter/action")}


def inspect_pair(ordinary, experimental):
    findings = []
    for label, source, suffix in (("ordinary", ordinary, ""), ("experimental", experimental, ".sms")):
        manifest = parse(source)
        if manifest.get("package") != PACKAGE + suffix:
            findings.append(label + "-package")
        sms = {node.get(ANDROID + "name") for node in manifest
               if node.tag == "uses-permission" or node.tag.startswith("uses-permission-sdk-")}
        if sms & SMS_PERMISSIONS != ({"android.permission.RECEIVE_SMS"} if suffix else set()):
            findings.append(label + "-permissions")

        receivers = manifest.findall("application/receiver")
        other = [receiver for receiver in receivers if receiver.get(ANDROID + "name") not in {
            "hamrah.protection.TaskAlerts", "androidx.work.impl.background.systemalarm.RescheduleReceiver",
            "androidx.work.impl.diagnostics.DiagnosticsReceiver", "androidx.profileinstaller.ProfileInstallReceiver",
            "androidx.work.impl.background.systemalarm.ConstraintProxyUpdateReceiver",
            "androidx.work.impl.background.systemalarm.ConstraintProxy$BatteryChargingProxy",
            "androidx.work.impl.background.systemalarm.ConstraintProxy$BatteryNotLowProxy",
            "androidx.work.impl.background.systemalarm.ConstraintProxy$StorageNotLowProxy",
            "androidx.work.impl.background.systemalarm.ConstraintProxy$NetworkStateProxy",
        } or SMS_ACTION in actions(receiver)]
        if suffix:
            valid = (len(other) == 1 and other[0].get(ANDROID + "name") == RECEIVER
                     and other[0].get(ANDROID + "exported") == "true"
                     and other[0].get(ANDROID + "permission") == "android.permission.BROADCAST_SMS"
                     and actions(other[0]) == {SMS_ACTION})
        else:
            valid = not other
        if not valid:
            findings.append(label + "-receiver")
    return {"findings": findings, "installation": "unknown", "grant": "unknown"}


def read(path):
    with Path(path).open("rb") as handle:
        data = handle.read(LIMIT + 1)
    if len(data) > LIMIT:
        raise ValueError("Invalid manifest")
    return data.decode("utf-8-sig")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ordinary")
    parser.add_argument("experimental")
    args = parser.parse_args(argv)
    try:
        result = inspect_pair(read(args.ordinary), read(args.experimental))
    except (OSError, ValueError):
        print("Invalid manifest input.", file=sys.stderr)
        return 2
    print(json.dumps(result))
    return int(bool(result["findings"]))


if __name__ == "__main__":
    sys.exit(main())
