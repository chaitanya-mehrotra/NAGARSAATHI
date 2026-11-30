from datetime import UTC, datetime, timedelta
from io import BytesIO

import pytest
from c2pa import Builder, Context, C2paSignerInfo, C2paSigningAlg, Signer
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID, ObjectIdentifier
from PIL import Image

from app.adapters.content_credentials import SOURCE_TYPE_URI, check_photo_origin


def certificate(
    name: str,
    key: ec.EllipticCurvePrivateKey,
    issuer_key: ec.EllipticCurvePrivateKey,
    issuer: x509.Certificate | None = None,
) -> x509.Certificate:
    now = datetime.now(UTC)
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name)])
    is_ca = issuer is None
    builder = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(subject if issuer is None else issuer.subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=1))
        .add_extension(x509.BasicConstraints(ca=is_ca, path_length=None), critical=True)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
        .add_extension(
            x509.AuthorityKeyIdentifier.from_issuer_public_key(issuer_key.public_key()),
            critical=False,
        )
        .add_extension(
            x509.KeyUsage(not is_ca, False, False, False, False, is_ca, is_ca, False, False),
            critical=True,
        )
    )
    if not is_ca:
        builder = builder.add_extension(
            x509.ExtendedKeyUsage([ObjectIdentifier("1.3.6.1.4.1.62558.2.1")]), critical=False
        )
    return builder.sign(issuer_key, hashes.SHA256())


@pytest.mark.parametrize(
    ("source_type", "expected_origin"),
    [
        ("trainedAlgorithmicMedia", "ai_generated"),
        ("compositeWithTrainedAlgorithmicMedia", "ai_edited"),
        ("digitalCapture", "unverified"),
    ],
)
def test_origin_requires_a_trusted_signed_ai_declaration(monkeypatch, source_type, expected_origin):
    root_key = ec.generate_private_key(ec.SECP256R1())
    leaf_key = ec.generate_private_key(ec.SECP256R1())
    root = certificate("Test CA", root_key, root_key)
    leaf = certificate("Test Signer", leaf_key, root_key, root)
    pem = serialization.Encoding.PEM
    signer_info = C2paSignerInfo(
        C2paSigningAlg.ES256,
        leaf.public_bytes(pem),
        leaf_key.private_bytes(pem, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()),
        None,
    )
    manifest = {
        "title": "Test upload",
        "assertions": [{
            "label": "c2pa.actions.v2",
            "data": {"actions": [{
                "action": "c2pa.created",
                "digitalSourceType": SOURCE_TYPE_URI + source_type,
            }]},
        }],
    }
    image, signed = BytesIO(), BytesIO()
    Image.new("RGB", (32, 32), "green").save(image, format="JPEG")
    assert check_photo_origin(image.getvalue(), "image/jpeg") == "unverified"
    image.seek(0)
    options = {"verify": {"verify_after_sign": False, "remote_manifest_fetch": False}}
    with (
        Context.from_dict(options) as context,
        Builder(manifest, context=context) as builder,
        Signer.from_info(signer_info) as signer,
    ):
        builder.sign(signer, "image/jpeg", image, signed)

    assert check_photo_origin(signed.getvalue(), "image/jpeg") == "unverified"
    from_dict = Context.from_dict
    trusted_root = {"user_anchors": root.public_bytes(pem).decode("ascii")}
    monkeypatch.setattr(
        Context, "from_dict", lambda settings: from_dict({**settings, "trust": trusted_root})
    )
    assert check_photo_origin(signed.getvalue(), "image/jpeg") == expected_origin
