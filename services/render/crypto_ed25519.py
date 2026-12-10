import base64
import json
from datetime import datetime, timezone
from typing import Any, Dict, Optional, Set, Tuple
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey


def canonical_json(value: Any) -> str:
    return json.dumps(value, separators=(",", ":"), sort_keys=True, ensure_ascii=False)


def generate_ed25519_keypair() -> Tuple[str, str]:
    private_key = Ed25519PrivateKey.generate()
    public_key = private_key.public_key()
    priv_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("utf-8")
    pub_pem = public_key.public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("utf-8")
    return pub_pem, priv_pem


def sign_envelope(envelope_wo_sig: Dict[str, Any], private_key_pem: str) -> str:
    private_key = serialization.load_pem_private_key(private_key_pem.encode("utf-8"), password=None)
    assert isinstance(private_key, Ed25519PrivateKey)
    canonical = canonical_json({
        "id": envelope_wo_sig["id"],
        "from": envelope_wo_sig["from"],
        "to": envelope_wo_sig["to"],
        "intent": envelope_wo_sig["intent"],
        "payload": envelope_wo_sig["payload"],
        "createdAt": envelope_wo_sig["createdAt"],
    }).encode("utf-8")
    sig = private_key.sign(canonical)
    return base64.b64encode(sig).decode("ascii")


def verify_envelope(
    envelope: Dict[str, Any],
    public_key_pem: str,
    registered_agents: Optional[Set[str]] = None,
    max_skew_seconds: int = 300,
) -> Tuple[bool, str]:
    valid_intents = {"delegate", "critique", "vote", "escalate", "result"}
    if envelope.get("intent") not in valid_intents:
        return False, "Neplatný intent obálky."
    if registered_agents is not None and envelope.get("to") not in registered_agents:
        return False, f"Příjemce '{envelope.get('to')}' není v registru."

    try:
        created_dt = datetime.fromisoformat(str(envelope.get("createdAt", "")).replace("Z", "+00:00"))
        skew = abs((datetime.now(timezone.utc) - created_dt).total_seconds())
        if skew > max_skew_seconds:
            return False, "Obálka je expirovaná nebo má nepovolený časový posun."
    except Exception:  # noqa: BLE001
        return False, "Neplatný ISO timestamp createdAt."

    try:
        pub_key = serialization.load_pem_public_key(public_key_pem.encode("utf-8"))
        assert isinstance(pub_key, Ed25519PublicKey)
        sig_bytes = base64.b64decode(str(envelope.get("signature", "")), validate=True)
        canonical = canonical_json({
            "id": envelope["id"],
            "from": envelope["from"],
            "to": envelope["to"],
            "intent": envelope["intent"],
            "payload": envelope["payload"],
            "createdAt": envelope["createdAt"],
        }).encode("utf-8")
        pub_key.verify(sig_bytes, canonical)
        return True, "OK"
    except (InvalidSignature, ValueError, KeyError, AssertionError) as exc:
        return False, f"Neplatný Ed25519 podpis: {exc}"
