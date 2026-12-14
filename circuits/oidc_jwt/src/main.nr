// Sesame OIDC circuit: proves possession of a valid RS256-signed OpenID Connect
// ID token from *some* issuer, bound to an ephemeral key, without revealing it.
//
// Public inputs (in this order; the Soroban contracts parse them positionally):
//   0 issuer_hash      Poseidon2 hash of the `iss` claim
//   1 jwk_fingerprint  Poseidon2 hash of the RSA modulus limbs
//   2 aud_hash         Poseidon2 hash of the `aud` claim
//   3 address_seed     Poseidon2(sub_hash, aud_hash, salt)
//   4 eph_pubkey_hi    first 16 bytes of the ed25519 ephemeral public key
//   5 eph_pubkey_lo    last 16 bytes of the ed25519 ephemeral public key
//   6 max_valid_until  unix seconds; the session/recovery proof expiry
//
// Every hash here must match packages/crypto-utils/src/index.ts.
use jwt::JWT;
use poseidon::poseidon2::Poseidon2;

global MAX_DATA_LENGTH: u32 = 1536;
global MAX_ISS_LENGTH: u32 = 93; // 3 chunks of 31 bytes
global MAX_AUD_LENGTH: u32 = 124; // 4 chunks
global MAX_SUB_LENGTH: u32 = 93; // 3 chunks
global NONCE_LENGTH: u32 = 64; // lowercase hex of a 32-byte field element

fn main(
    data: BoundedVec<u8, MAX_DATA_LENGTH>,
    base64_decode_offset: u32,
    pubkey_modulus_limbs: [u128; 18],
    redc_params_limbs: [u128; 18],
    signature_limbs: [u128; 18],
    salt: Field,
    jwt_randomness: Field,
    issuer_hash: pub Field,
    jwk_fingerprint: pub Field,
    aud_hash: pub Field,
    address_seed: pub Field,
    eph_pubkey_hi: pub Field,
    eph_pubkey_lo: pub Field,
    max_valid_until: pub u64,
) {
    // The decode offset must be exactly the payload start, so claims can only be
    // read from the correctly aligned, signed payload.
    assert_offset_is_payload_start(data, base64_decode_offset);

    let jwt = JWT::init(
        data,
        base64_decode_offset,
        pubkey_modulus_limbs,
        redc_params_limbs,
        signature_limbs,
    );
    // 1. RSA-SHA256 (PKCS#1 v1.5, e = 65537) signature over header.payload
    jwt.verify();

    // 2. Key fingerprint
    let mut limbs: [Field; 18] = [0; 18];
    for i in 0..18 {
        limbs[i] = pubkey_modulus_limbs[i] as Field;
    }
    assert(Poseidon2::hash(limbs, 18) == jwk_fingerprint, "jwk fingerprint mismatch");

    // 3. iss
    let iss: BoundedVec<u8, MAX_ISS_LENGTH> = jwt.get_claim_string("iss".as_bytes());
    assert(hash_string::<MAX_ISS_LENGTH, 4>(iss) == issuer_hash, "issuer hash mismatch");

    // 4. aud
    let aud: BoundedVec<u8, MAX_AUD_LENGTH> = jwt.get_claim_string("aud".as_bytes());
    let computed_aud_hash = hash_string::<MAX_AUD_LENGTH, 5>(aud);
    assert(computed_aud_hash == aud_hash, "aud hash mismatch");

    // 5. sub -> address_seed
    let sub: BoundedVec<u8, MAX_SUB_LENGTH> = jwt.get_claim_string("sub".as_bytes());
    let sub_hash = hash_string::<MAX_SUB_LENGTH, 4>(sub);
    assert(
        Poseidon2::hash([sub_hash, computed_aud_hash, salt], 3) == address_seed,
        "address seed mismatch",
    );

    // 6. nonce binds the token to the ephemeral key and expiry
    eph_pubkey_hi.assert_max_bit_size::<128>();
    eph_pubkey_lo.assert_max_bit_size::<128>();
    let nonce_field = Poseidon2::hash(
        [eph_pubkey_hi, eph_pubkey_lo, max_valid_until as Field, jwt_randomness],
        4,
    );
    let expected_nonce: BoundedVec<u8, NONCE_LENGTH> =
        BoundedVec::from_array(field_to_hex(nonce_field));
    jwt.assert_claim_string("nonce".as_bytes(), expected_nonce);
}

/// data[offset - 1] is the first '.' in the signed data.
fn assert_offset_is_payload_start(data: BoundedVec<u8, MAX_DATA_LENGTH>, offset: u32) {
    assert((offset > 0) & (offset < data.len()), "bad decode offset");
    let storage = data.storage();
    let mut dot_found = false;
    for i in 0..MAX_DATA_LENGTH {
        let is_dot = storage[i] == 46;
        if i + 1 < offset {
            dot_found = dot_found | is_dot;
        }
    }
    assert(!dot_found, "decode offset is past the header");
    assert(storage[offset - 1] == 46, "decode offset must follow the header dot");
}

/// Poseidon2(len, chunk_0, ..., chunk_{M-2}), chunks are big-endian 31-byte words.
/// Bytes past `len` are masked to zero. Values containing '"' or '\' are rejected
/// so a claim can never be extended across a JSON string boundary.
fn hash_string<let N: u32, let M: u32>(v: BoundedVec<u8, N>) -> Field {
    let storage = v.storage();
    let len = v.len();
    let mut inputs: [Field; M] = [0; M];
    inputs[0] = len as Field;
    for k in 0..(M - 1) {
        let mut acc: Field = 0;
        for j in 0..31 {
            let idx = k * 31 + j;
            let mut b: u8 = 0;
            if idx < N {
                if idx < len {
                    b = storage[idx];
                    assert((b != 34) & (b != 92), "claim contains a quote or backslash");
                }
            }
            acc = acc * 256 + b as Field;
        }
        inputs[k + 1] = acc;
    }
    Poseidon2::hash(inputs, M)
}

fn field_to_hex(x: Field) -> [u8; 64] {
    let bytes: [u8; 32] = x.to_be_bytes();
    let mut out: [u8; 64] = [0; 64];
    for i in 0..32 {
        out[2 * i] = hex_char(bytes[i] >> 4);
        out[2 * i + 1] = hex_char(bytes[i] & 15);
    }
    out
}

fn hex_char(n: u8) -> u8 {
    if n < 10 { 48 + n } else { 87 + n }
}
