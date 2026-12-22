"""Build candidate scripts from the verified, distinct production route families."""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path("frontend/src/pages/shared-feed/scripts")
BASE = "52c973beb06ae0a1bbc6267c9ac85b62fcda3392"
HASHES = {
    "general": "873b6cb5b7ae2237d91d0ed60fa38df53d3b76e238d7b394ea56351912f30b17",
    "geo": "d32d43c57e42edd114efa0e3d701f1bb442f4f1d5d02907aaaad728ec65443cf",
    "review": "a31052fb1ebc7e041cf27c14c202fc49c5d1a54f85d4cd1a5a49db11b78742a6",
}


def replace_once(body, needle, replacement):
    if body.count(needle) != 1:
        raise ValueError("Missing or repeated binding: " + needle[:70])
    return body.replace(needle, replacement)


def compose(body, old, new):
    body = replace_once(body, old, new)
    trigger = 'if(a==="settings-threads-own-posts")return polisMetaScopeForRelease().readOwnPosts(n),e.abrupt("return");'
    body = replace_once(body, trigger, trigger + trigger.replace(
        "settings-threads-own-posts", "settings-facebook-page-posts"
    ).replace("readOwnPosts", "togglePagePosts"))
    body = replace_once(body, "a.providerDisplayName||a.providerUserId||e.family",
                        "a.providerDisplayName||e.family")
    label = re.search(r'var ([nr])=\[t\.provider,t\.connectionId\|\|e\.connectionId,t\.targetId\]\.filter\(Boolean\)\.join\(":"\);', body)
    if not label:
        raise ValueError("Missing target label binding")
    body = replace_once(body, label[0], "")
    key = label[1]
    # Keep the public profile controls in the publishing family untouched.
    markup = re.search(
        r"""\\n          <em title="'\)\.concat\((\w+)\(""" + key +
        r"""\),'">'\)\.concat\(\1\(""" + key +
        r"""\|\|t.targetId\|\|"target"\),"</em>""", body)
    if not markup:
        raise ValueError("Missing target label")
    body = replace_once(body, markup[0], r"""').concat(""" + '""' + ',"')
    selected = re.search(r'([ic])\.length\?\([uv]="Crosspost selected"', body)
    if not selected:
        raise ValueError("Missing selected destinations")
    slot = r"""Connect or refresh an account to make targets selectable.</div>',"\n    ")"""
    body = replace_once(body, slot, slot + ".concat(polisMetaScopeForRelease().instagramSummary(" + selected[1] + ",e))")
    return body


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("existing_release", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    args.candidate.mkdir(parents=True, exist_ok=True)
    scope = SOURCE / "metaPublishingScope.js"
    old = subprocess.check_output(
        ["git", "show", f"{BASE}:{scope.as_posix()}"], cwd=ROOT, text=True, encoding="utf-8"
    ).replace("export function", "function")
    reader = (ROOT / SOURCE / "facebookPagePosts.js").read_text(encoding="utf-8")
    new = replace_once(
        (ROOT / scope).read_text(encoding="utf-8"),
        'import { createFacebookPagePosts } from "./facebookPagePosts.js";',
        reader,
    ).replace("export function", "function")
    proof = {}
    for variant, expected in HASHES.items():
        name = variant + ".js"
        original = (args.existing_release / name).read_bytes()
        if hashlib.sha256(original).hexdigest() != expected:
            raise ValueError("Unexpected parent bundle: " + variant)
        candidate = compose(original.decode(), old, new).encode()
        target = args.candidate / name
        target.write_bytes(candidate)
        subprocess.run(["node", "--check", target], cwd=ROOT, check=True)
        proof[variant] = {"before": expected, "after": hashlib.sha256(candidate).hexdigest()}
    (args.candidate / "proof.json").write_text(json.dumps(proof, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
