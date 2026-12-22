"""Apply the scoped source changes to each of the three existing production bundles."""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = "060f7ee3277faa16d2dcb06a43472afafedf1295"
MODULE = "frontend/src/pages/shared-feed/scripts/metaPublishingScope.js"
HASHES = {
    "general": "aac26c0690114b1ed1d79b5b7ac9fad6e8e9e4140e023c3aeaabbd6a8e43658c",
    "geo": "7bb090659fb9bc5e0351027936478f76b272eda38312d6090e725e43bba10844",
    "review": "7e0a536985d5e18be8e6eca922ce398be804219f6c2fb54fe0ec964b57a89faf",
}

def script_module(source):
    return source.replace("\r\n", "\n").replace("export function createMetaPublishingScope(", "function createMetaPublishingScope(", 1)

def localize(script, marker, fixes):
    if script.count(marker) != 1:
        raise ValueError("Expected one marker: " + marker)
    position = script.index(marker)
    start = script.rindex("}function ", 0, position) + 1
    end = script.index("}function ", position) + 1
    part = script[start:end]
    for pattern, replacement in fixes:
        if len(re.findall(pattern, part)) != 1:
            raise ValueError("Expected one affected binding: " + pattern)
        part = re.sub(pattern, replacement, part)
    return script[:start] + part + script[end:]

def assemble(script, old_module, new_module):
    if script.count(old_module) != 1:
        raise ValueError("Expected previous source module")
    script = script.replace(old_module, new_module)
    api = "polisMetaScopeForRelease()"
    script = localize(script, '"Connected accounts are unavailable."', [
        (r"var t,n,a,r,o,i,s,c=arguments;", "var approvalAvailability,t,n,a,r,o,i,s,c=arguments;"),
        (r"case 6:if\(a.loading=", "case 6:if(approvalAvailability={},a.availability=approvalAvailability,a.loading="),
        (r"case 18:s=e.sent,a.connections=", "case 18:s=e.sent,approvalAvailability.providers=s.providerAvailability,a.connections="),
    ])
    script = localize(script, '"Choose a provider to connect."', [
        (r"var n,a,r,o,i,s,c,l=arguments;", "var approvalRequest,n,a,r,o,i,s,c,l=arguments;"),
        (r'if\(r=([\w$]+)\(\),o=("boolean".*?n.allowCrosspostMentions),"bluesky"!==a',
         r'r=\1();o=\2;approvalRequest=' + api + r'.startRequest(a,n.connectionId,o);if(approvalRequest.message)return $APPROVAL_TOAST$(approvalRequest.message),e.abrupt("return");if("bluesky"!==a'),
        (r'return ([\w$]+)\("Choose a provider to connect\."\)(.*?)\$APPROVAL_TOAST\$',
         r'return \1("Choose a provider to connect.")\2\1'),
        (r"body:\{allowCrosspostMentions:o\}", "body:approvalRequest.body"),
        (r'r.error=([\w$]+)\(e.t0,"Connection start failed."\)',
         "r.error=" + api + r'.startError(r,a,e.t0)||\1(e.t0,"Connection start failed.")'),
    ])
    script = localize(script, '" is available when this channel is needed."', [
        (r'if\(!t\)return\{label:"Not connected"', 'if(!t&&!'+api+'.canStartNew(e.key))return '+api+'.pendingStatus;if(!t)return{label:"Not connected"'),
    ])
    script = localize(script, ' data-reconnect="true"', [
        (r"""concat\(([\w$]+)\(e.key\),'" data-reconnect="true"'\)""",
         r"""concat(\1(e.key),'" data-reconnect="true" data-connection-id="',\1(a.connectionId),'"')"""),
    ])
    # The delegated click handler is large. Match the unique subexpression bound to the clicked node.
    for pattern, replacement in [
        (r'(\([\w$]+,\{)allowCrosspostMentions:(![\w$]+\|\|!0===[\w$]+\.checked,forceOAuth:"true"===[\w$]+\(([\w$]+)\.getAttribute\("data-reconnect"\)\))',
         r'\1connectionId:\3.getAttribute("data-connection-id"),allowCrosspostMentions:\2'),
        (r'\.organizationSocial=\{connections:([\w$]+)\.connections\|\|\[\],loaded:',
         r'.organizationSocial={connections:\1.connections||[],availability:{providers:\1.providerAvailability},loaded:'),
    ]:
        if len(re.findall(pattern, script)) != 1:
            raise ValueError("Expected one binding: " + pattern)
        script = re.sub(pattern, replacement, script)
    return script

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("existing_release", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    args.candidate.mkdir(parents=True, exist_ok=True)
    old = script_module(subprocess.check_output(["git", "show", f"{BASE}:{MODULE}"], cwd=ROOT).decode())
    new = script_module((ROOT / MODULE).read_text(encoding="utf-8"))
    hashes = {}
    for variant, expected in HASHES.items():
        name = variant + ".js"
        body = (args.existing_release / name).read_bytes()
        if hashlib.sha256(body).hexdigest() != expected:
            raise ValueError("Different parent bundle: " + variant)
        candidate = assemble(body.decode(), old, new).encode()
        (args.candidate / name).write_bytes(candidate)
        hashes[variant] = {"before": expected, "after": hashlib.sha256(candidate).hexdigest()}
    (args.candidate / "proof.json").write_text(json.dumps(hashes, indent=2) + "\n", encoding="utf-8")

if __name__ == "__main__":
    main()
