import {createHash} from "node:crypto";
import {openSync, fstatSync, readSync, closeSync} from "node:fs";

export function wasmArtifact(path) {
  const fd=openSync(path,"r");
  try {
    const stat=fstatSync(fd);
    const {size}=stat;
    if (!stat.isFile() || size<8 || size>128*1024) throw new Error("Choose a regular WASM file under 128 KiB for this pilot.");
    const bytes=Buffer.alloc(size);
    if(readSync(fd,bytes,0,size,0)!==size || readSync(fd,Buffer.alloc(1),0,1,size)!==0 ||
       !bytes.subarray(0,8).equals(Buffer.from("0061736d01000000","hex")) || !WebAssembly.validate(bytes)) {
      throw new Error("Invalid or changing WASM binary.");
    }
    return {bytes,hash:createHash("sha256").update(bytes).digest("hex")};
  } finally {closeSync(fd);}
}

export function checkCompatibleSpec(candidate, baseline) {
  const describe = (spec, name) => {
    const fn=spec.getFunc(name);
    return JSON.stringify([fn.inputs().map(v=>v.type().toXDR("base64")),fn.outputs().map(v=>v.toXDR("base64"))]);
  };
  for (const name of ["nonce","version","upgrade_public"]) {
    try {
      if (describe(candidate,name)===describe(baseline,name)) continue;
    } catch {}
    throw new Error("The candidate WASM must preserve the ReleaseProof interface: "+name);
  }
}
