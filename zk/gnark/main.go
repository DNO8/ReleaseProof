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
	"time"

	"github.com/consensys/gnark-crypto/ecc"
	cr "github.com/consensys/gnark-crypto/ecc/bn254/fr"
	cm "github.com/consensys/gnark-crypto/ecc/bn254/fr/mimc"
	"github.com/consensys/gnark/backend"
	"github.com/consensys/gnark/backend/groth16"
	gb "github.com/consensys/gnark/backend/groth16/bn254"
	"github.com/consensys/gnark/frontend"
	"github.com/consensys/gnark/frontend/cs/r1cs"
	"github.com/consensys/gnark/std/algebra/emulated/sw_emulated"
	"github.com/consensys/gnark/std/hash/mimc"
	"github.com/consensys/gnark/std/hash/sha2"
	"github.com/consensys/gnark/std/math/emulated"
	"github.com/consensys/gnark/std/math/uints"
	se "github.com/consensys/gnark/std/signature/ecdsa"
	"github.com/consensys/gnark/test"
)

const origin = "http://localhost:5173"
const rpID = "localhost"
const prefix = `{"type":"webauthn.get","challenge":"`
const suffix = `","origin":"` + origin + `","crossOrigin":false}`
const chromeExtra = `,"other_keys_can_be_added_here":"do not compare clientDataJSON against a template. See https://goo.gl/yabPex"}`
const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

type assertion struct {
	Pub       se.PublicKey[emulated.P256Fp, emulated.P256Fr]
	Sig       se.Signature[emulated.P256Fr]
	Flag      frontend.Variable
	Extra     frontend.Variable
	Counter   [4]frontend.Variable
	Salt      frontend.Variable
	Sibling   [2]frontend.Variable
	Direction [2]frontend.Variable
}

type circuit struct {
	Hi   frontend.Variable `gnark:",public"`
	Lo   frontend.Variable `gnark:",public"`
	Root frontend.Variable `gnark:",public"`
	Auth [2]assertion
}

func mh(api frontend.API, items ...frontend.Variable) frontend.Variable {
	h, err := mimc.NewMiMC(api)
	if err != nil {
		panic(err)
	}
	h.Write(items...)
	return h.Sum()
}

func sha(api frontend.API, data []uints.U8) []uints.U8 {
	h, err := sha2.New(api)
	if err != nil {
		panic(err)
	}
	h.Write(data)
	return h.Sum()
}

func challengeBase64(api frontend.API, hi, lo frontend.Variable) []uints.U8 {
	// Full, untruncated 32-byte challenge with RFC 4648 base64url/no padding.
	var serial []frontend.Variable
	for _, limb := range []frontend.Variable{hi, lo} {
		b := api.ToBinary(limb, 128)
		for i := len(b) - 1; i >= 0; i-- {
			serial = append(serial, b[i])
		}
	}
	for len(serial)%6 != 0 {
		serial = append(serial, 0)
	}
	out := make([]uints.U8, 0, len(serial)/6)
	for off := 0; off < len(serial); off += 6 {
		b := serial[off : off+6]
		idx := api.FromBinary(b[5], b[4], b[3], b[2], b[1], b[0])
		// Six explicitly constrained bits recursively select one ASCII byte.
		choices := make([]frontend.Variable, 64)
		for i := range choices {
			choices[i] = uint8(digits[i])
		}
		for l := 5; l >= 0; l-- {
			for j := 0; j < len(choices)/2; j++ {
				choices[j] = api.Select(b[l], choices[2*j+1], choices[2*j])
			}
			choices = choices[:len(choices)/2]
		}
		_ = idx
		out = append(out, uints.U8{Val: choices[0]})
	}
	return out
}

func (z *circuit) Define(api frontend.API) error {
	fp, err := emulated.NewField[emulated.P256Fp](api)
	if err != nil {
		return err
	}
	fr, err := emulated.NewField[emulated.P256Fr](api)
	if err != nil {
		return err
	}
	curve, err := sw_emulated.New[emulated.P256Fp, emulated.P256Fr](api, sw_emulated.GetP256Params())
	if err != nil {
		return err
	}
	client := append(uints.NewU8Array([]byte(prefix)), challengeBase64(api, z.Hi, z.Lo)...)
	client = append(client, uints.NewU8Array([]byte(suffix[:len(suffix)-1]))...)
	short := append(append([]uints.U8{}, client...), uints.NewU8('}'))
	wide := append(client, uints.NewU8Array([]byte(chromeExtra))...)
	hashes := [][]uints.U8{sha(api, short), sha(api, wide)}
	rpHash := sha256.Sum256([]byte(rpID))
	var roots [2]frontend.Variable
	for i := range z.Auth {
		a := &z.Auth[i]
		p := sw_emulated.AffinePoint[emulated.P256Fp](a.Pub)
		fp.AssertIsInRange(&p.X)
		fp.AssertIsInRange(&p.Y)
		curve.AssertIsOnCurve(&p)
		api.AssertIsEqual(api.And(fp.IsZero(&p.X), fp.IsZero(&p.Y)), 0)
		fr.AssertIsInRange(&a.Sig.R)
		fr.AssertIsInRange(&a.Sig.S)
		api.AssertIsEqual(fr.IsZero(&a.Sig.R), 0)
		api.AssertIsEqual(fr.IsZero(&a.Sig.S), 0)

		// Base fixed-format WebAuthn assertion only: 37 byte authenticator data,
		// same-origin clientDataJSON in the exact specified order, user-present and verified.
		flags := api.ToBinary(a.Flag, 8)
		api.AssertIsEqual(flags[0], 1) // UP
		api.AssertIsEqual(flags[2], 1) // UV
		for _, bit := range []int{1, 5, 6, 7} {
			api.AssertIsEqual(flags[bit], 0)
		}
		api.AssertIsEqual(api.And(flags[4], api.Sub(1, flags[3])), 0) // BS => BE
		body := append(uints.NewU8Array(rpHash[:]), uints.U8{Val: a.Flag})
		for _, b := range a.Counter {
			api.ToBinary(b, 8)
			body = append(body, uints.U8{Val: b})
		}
		api.AssertIsBoolean(a.Extra)
		for j := range hashes[0] {
			body = append(body, uints.U8{Val: api.Select(a.Extra, hashes[1][j].Val, hashes[0][j].Val)})
		}
		digest := sha(api, body)
		var bits []frontend.Variable
		for j := len(digest) - 1; j >= 0; j-- {
			bits = append(bits, api.ToBinary(digest[j].Val, 8)...)
		}
		message := fr.Reduce(fr.FromBits(bits...))
		a.Pub.Verify(api, sw_emulated.GetP256Params(), message, &a.Sig)

		bx, by := fp.ToBitsCanonical(&p.X), fp.ToBitsCanonical(&p.Y)
		items := []frontend.Variable{19001, i + 1, a.Salt}
		for _, bits := range [][]frontend.Variable{bx, by} {
			for off := 0; off < 256; off += 64 {
				items = append(items, api.FromBinary(bits[off:off+64]...))
			}
		}
		root := mh(api, items...)
		for j := range a.Sibling {
			d := a.Direction[j]
			api.AssertIsBoolean(d)
			root = mh(api, 19002, api.Select(d, a.Sibling[j], root), api.Select(d, root, a.Sibling[j]))
		}
		roots[i] = root
	}
	sameX := fp.IsZero(fp.Sub(&z.Auth[0].Pub.X, &z.Auth[1].Pub.X))
	sameY := fp.IsZero(fp.Sub(&z.Auth[0].Pub.Y, &z.Auth[1].Pub.Y))
	api.AssertIsEqual(api.And(sameX, sameY), 0)
	api.AssertIsEqual(mh(api, 19003, roots[0], roots[1]), z.Root)
	return nil
}

func mhNative(ns ...*big.Int) *big.Int {
	h := cm.NewMiMC()
	for _, n := range ns {
		var x cr.Element
		x.SetBigInt(n)
		b := x.Bytes()
		if _, err := h.Write(b[:]); err != nil {
			panic(err)
		}
	}
	return new(big.Int).SetBytes(h.Sum(nil))
}
func bi(i int64) *big.Int { return big.NewInt(i) }
func leaf(role int, k *ecdsa.PrivateKey, salt *big.Int) *big.Int {
	items := []*big.Int{bi(19001), bi(int64(role)), salt}
	for _, coord := range []*big.Int{k.X, k.Y} {
		v := new(big.Int).Set(coord)
		for i := 0; i < 4; i++ {
			items = append(items, new(big.Int).SetUint64(v.Uint64()))
			v.Rsh(v, 64)
		}
	}
	return mhNative(items...)
}

func assignment(digest [32]byte, actualOrigin, actualRp string, actualFlag uint8, overlap bool) circuit {
	z := circuit{Hi: new(big.Int).SetBytes(digest[:16]), Lo: new(big.Int).SetBytes(digest[16:])}
	var roots [2]*big.Int
	var common *ecdsa.PrivateKey
	for i := range z.Auth {
		var k [4]*ecdsa.PrivateKey
		var salts [4]*big.Int
		var leaves [4]*big.Int
		for j := range k {
			var err error
			k[j], err = ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
			if err != nil {
				panic(err)
			}
			if j == 0 && overlap {
				if common == nil {
					common = k[j]
				} else {
					k[j] = common
				}
			}
			salts[j], err = rand.Int(rand.Reader, ecc.BN254.ScalarField())
			if err != nil {
				panic(err)
			}
			leaves[j] = leaf(i+1, k[j], salts[j])
		}
		roots[i] = mhNative(bi(19002), mhNative(bi(19002), leaves[0], leaves[1]), mhNative(bi(19002), leaves[2], leaves[3]))
		rph := sha256.Sum256([]byte(actualRp))
		cdh := sha256.Sum256([]byte(prefix + base64.RawURLEncoding.EncodeToString(digest[:]) + `","origin":"` + actualOrigin + `","crossOrigin":false}`))
		transcript := append(rph[:], actualFlag, 0, 0, 0, 1)
		transcript = append(transcript, cdh[:]...)
		hash := sha256.Sum256(transcript)
		r, s, err := ecdsa.Sign(rand.Reader, k[0], hash[:])
		if err != nil {
			panic(err)
		}
		z.Auth[i] = assertion{
			Pub:  se.PublicKey[emulated.P256Fp, emulated.P256Fr]{X: emulated.ValueOf[emulated.P256Fp](k[0].X), Y: emulated.ValueOf[emulated.P256Fp](k[0].Y)},
			Sig:  se.Signature[emulated.P256Fr]{R: emulated.ValueOf[emulated.P256Fr](r), S: emulated.ValueOf[emulated.P256Fr](s)},
			Flag: actualFlag, Extra: 0, Counter: [4]frontend.Variable{0, 0, 0, 1},
			Salt: salts[0], Sibling: [2]frontend.Variable{leaves[1], mhNative(bi(19002), leaves[2], leaves[3])}, Direction: [2]frontend.Variable{0, 0},
		}
	}
	z.Root = mhNative(bi(19003), roots[0], roots[1])
	return z
}

func checked(err error) {
	if err != nil {
		panic(err)
	}
}
func main() {
	r1, err := frontend.Compile(ecc.BN254.ScalarField(), r1cs.NewBuilder, &circuit{})
	checked(err)
	fmt.Printf("constraints=%d\n", r1.GetNbConstraints())
	digest := sha256.Sum256([]byte("ReleaseProof synthetic exact upgrade statement"))
	z := assignment(digest, origin, rpID, 5, false)
	if len(os.Args) > 2 {
		z, digest = browserAssignment(os.Args[2])
	}
	check := func(name string, a circuit, valid bool) {
		err := test.IsSolved(&circuit{}, &a, ecc.BN254.ScalarField())
		if (err == nil) != valid {
			panic(fmt.Sprintf("unexpected %s: %v", name, err))
		}
		fmt.Printf("%s accepted=%v\n", name, valid)
	}
	check("valid", z, true)
	a := z
	a.Lo = bi(1)
	check("wrong approval challenge", a, false)
	a = z
	a.Root = bi(1)
	check("wrong policy root", a, false)
	a = z
	a.Auth[1].Sig.S = emulated.ValueOf[emulated.P256Fr](0)
	check("one approval", a, false)
	check("same signer both roles", assignment(digest, origin, rpID, 5, true), false)
	check("wrong relying party", assignment(digest, origin, "example.com", 5, false), false)
	check("wrong origin", assignment(digest, "https://example.com", rpID, 5, false), false)
	check("user verification off", assignment(digest, origin, rpID, 1, false), false)
	if len(os.Args) < 2 {
		return
	}
	// Local setup, disposable only. Use a verified independent ceremony before any real deployment.
	pk, vk := groth16.NewProvingKey(ecc.BN254), groth16.NewVerifyingKey(ecc.BN254)
	stage := time.Now()
	cache := os.Getenv("RP_LOCAL_SETUP")
	if cache != "" {
		if _, err := os.Stat(cache + ".pk"); err == nil {
			pf, err := os.Open(cache + ".pk")
			checked(err)
			_, err = pk.ReadFrom(pf)
			checked(err)
			checked(pf.Close())
			vf, err := os.Open(cache + ".vk")
			checked(err)
			_, err = vk.ReadFrom(vf)
			checked(err)
			checked(vf.Close())
			fmt.Printf("read explicit local circuit setup in %s\n", time.Since(stage))
		} else {
			pk, vk, err = groth16.Setup(r1)
			checked(err)
			fmt.Printf("synthetic setup complete in %s\n", time.Since(stage))
			pf, err := os.OpenFile(cache+".pk", os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
			checked(err)
			_, err = pk.WriteTo(pf)
			checked(err)
			checked(pf.Close())
			vf, err := os.OpenFile(cache+".vk", os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
			checked(err)
			_, err = vk.WriteTo(vf)
			checked(err)
			checked(vf.Close())
		}
	} else {
		pk, vk, err = groth16.Setup(r1)
		checked(err)
		fmt.Printf("synthetic setup complete in %s\n", time.Since(stage))
	}
	w, err := frontend.NewWitness(&z, ecc.BN254.ScalarField())
	checked(err)
	pub, err := w.Public()
	checked(err)
	stage = time.Now()
	proof, err := groth16.Prove(r1, pk, w, backend.WithProverHashToFieldFunction(sha256.New()))
	checked(err)
	checked(groth16.Verify(proof, vk, pub, backend.WithVerifierHashToFieldFunction(sha256.New())))
	fmt.Printf("Groth16 proof generated and verified in %.3f seconds\n", time.Since(stage).Seconds())
	p := proof.(*gb.Proof)
	v := vk.(*gb.VerifyingKey)
	// Gnark R1CS may use extra proof commitments for its lookup/bit instructions.
	// Do not encode as standard Groth16 in that case (requires a different verifier ABI).
	if len(p.Commitments) > 1 || len(p.Commitments) != len(v.PublicAndCommitmentCommitted) {
		fmt.Printf("proof verified in gnark; %d auxiliary commitments require a dedicated Soroban verifier\n", len(p.Commitments))
		return
	}
	b := p.Ar.RawBytes()
	c := p.Krs.RawBytes()
	g := p.Bs.RawBytes()
	pbytes := append(append(b[:], g[:]...), c[:]...)
	a1 := v.G1.Alpha.RawBytes()
	b2 := v.G2.Beta.RawBytes()
	g2 := v.G2.Gamma.RawBytes()
	d2 := v.G2.Delta.RawBytes()
	key := append(append(append(a1[:], b2[:]...), g2[:]...), d2[:]...)
	for _, k := range v.G1.K {
		enc := k.RawBytes()
		key = append(key, enc[:]...)
	}
	if len(p.Commitments) == 1 {
		enc := p.Commitments[0].RawBytes()
		pbytes = append(pbytes, enc[:]...)
		pok := p.CommitmentPok.RawBytes()
		pbytes = append(pbytes, pok[:]...)
		k1 := v.CommitmentKeys[0].GSigmaNeg.RawBytes()
		k2 := v.CommitmentKeys[0].G.RawBytes()
		key = append(key, k1[:]...)
		key = append(key, k2[:]...)
		var mask byte
		prev := 0
		for _, at := range v.PublicAndCommitmentCommitted[0] {
			if at <= prev || at > 3 {
				panic("unexpected public input commitment mapping")
			}
			mask |= 1 << (at - 1)
			prev = at
		}
		key = append(key, mask)
		fmt.Printf("specialized single-commitment proof verified; public mask=%d\n", mask)
	}
	root := z.Root.(*big.Int).FillBytes(make([]byte, 32))
	out, err := json.MarshalIndent(map[string]string{"statement": hex.EncodeToString(digest[:]), "policy_root": hex.EncodeToString(root), "proof": hex.EncodeToString(pbytes), "verification_key": hex.EncodeToString(key)}, "", "  ")
	checked(err)
	checked(os.WriteFile(os.Args[1], out, 0644))
}
