package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math/big"
	"os"

	"github.com/consensys/gnark-crypto/ecc"
	"github.com/consensys/gnark/frontend"
	"github.com/consensys/gnark/std/math/emulated"
	se "github.com/consensys/gnark/std/signature/ecdsa"
)

// Disposable private Chromium fixture. Do not collect real user key material,
// website login assertions or production identities through the fixture path.
type captured struct {
	Digest  string `json:"challengeHex"`
	Entries []struct {
		Public        string `json:"publicKeyHex"` // 65-byte uncompressed SEC1, with 04 prefix
		Authenticator string `json:"authenticatorDataHex"`
		Client        string `json:"clientDataJSON"`
		Signature     string `json:"signatureHex"` // compact r||s ES256 (64-byte)
	} `json:"approvals"`
}

func unhex(s string, size int) []byte {
	data, err := hex.DecodeString(s)
	checked(err)
	if size != -1 && len(data) != size {
		panic(fmt.Sprintf("expected %d bytes, got %d", size, len(data)))
	}
	return data
}

func browserAssignment(path string) (circuit, [32]byte) {
	raw, err := os.ReadFile(path)
	checked(err)
	var file captured
	checked(json.Unmarshal(raw, &file))
	if len(file.Entries) != 2 {
		panic("expected exactly two fixture approvals")
	}
	var digest [32]byte
	copy(digest[:], unhex(file.Digest, 32))
	z := circuit{Hi: new(big.Int).SetBytes(digest[:16]), Lo: new(big.Int).SetBytes(digest[16:])}
	var roots [2]*big.Int
	for i, a := range file.Entries {
		x, y := elliptic.Unmarshal(elliptic.P256(), unhex(a.Public, 65))
		if x == nil {
			panic("invalid P256 test key")
		}
		auth := unhex(a.Authenticator, 37)
		client := []byte(a.Client)
		head := prefix + base64.RawURLEncoding.EncodeToString(digest[:])
		extra := 0
		if string(client) == head+suffix[:len(suffix)-1]+chromeExtra {
			extra = 1
		} else if string(client) != head+suffix {
			panic("unsupported clientDataJSON profile")
		}
		rd := sha256.Sum256([]byte(rpID))
		if string(rd[:]) != string(auth[:32]) {
			panic("unexpected RP hash")
		}
		ch := sha256.Sum256(client)
		check := sha256.Sum256(append(append([]byte{}, auth...), ch[:]...))
		compact := unhex(a.Signature, 64)
		r, s := new(big.Int).SetBytes(compact[:32]), new(big.Int).SetBytes(compact[32:])
		pub := ecdsa.PublicKey{Curve: elliptic.P256(), X: x, Y: y}
		if !ecdsa.Verify(&pub, check[:], r, s) {
			panic("invalid browser assertion")
		}
		var salts [4]*big.Int
		var leaves [4]*big.Int
		for j := range leaves {
			k := &ecdsa.PrivateKey{PublicKey: pub}
			if j != 0 {
				k, err = ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
				checked(err)
			}
			salts[j], err = rand.Int(rand.Reader, ecc.BN254.ScalarField())
			checked(err)
			leaves[j] = leaf(i+1, k, salts[j])
		}
		parents := []*big.Int{mhNative(bi(19002), leaves[0], leaves[1]), mhNative(bi(19002), leaves[2], leaves[3])}
		roots[i] = mhNative(bi(19002), parents[0], parents[1])
		z.Auth[i] = assertion{
			Pub:  se.PublicKey[emulated.P256Fp, emulated.P256Fr]{X: emulated.ValueOf[emulated.P256Fp](x), Y: emulated.ValueOf[emulated.P256Fp](y)},
			Sig:  se.Signature[emulated.P256Fr]{R: emulated.ValueOf[emulated.P256Fr](r), S: emulated.ValueOf[emulated.P256Fr](s)},
			Flag: auth[32], Extra: extra, Counter: [4]frontend.Variable{auth[33], auth[34], auth[35], auth[36]},
			Salt: salts[0], Sibling: [2]frontend.Variable{leaves[1], parents[1]}, Direction: [2]frontend.Variable{0, 0},
		}
	}
	z.Root = mhNative(bi(19003), roots[0], roots[1])
	return z, digest
}
