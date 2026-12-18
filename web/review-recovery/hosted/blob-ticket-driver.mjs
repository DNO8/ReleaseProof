// Inject the pinned Blob SDK (keeps contract tests offline).
export function privateBlobDriver({get, head, put, BlobNotFoundError, BlobPreconditionFailedError, BlobAlreadyExistsError}) {
  const options=()=>({access:'private',abortSignal:AbortSignal.timeout(5000)});
  async function metadata(key) {
    try { return await head(key,{abortSignal:AbortSignal.timeout(5000)}); }
    catch(e){ if(BlobNotFoundError && e instanceof BlobNotFoundError)return null; throw e; }
  }
  async function read(key){
    // The download response ETag may describe a transformed representation.
    // Use only the Blob API's object ETag for ifMatch, and pair it with data
    // bracketed by two reads of that same metadata version.
    for(let i=0;i<3;i++){
      const before=await metadata(key);
      if(!before)return null;
      if(before.pathname!==key||typeof before.etag!=='string'||!before.etag)throw Error('Ticket metadata unavailable.');
      const blob=await get(key,{...options(),useCache:false});
      if(!blob)continue;
      if(blob.statusCode!==200||!blob.stream||!Number.isSafeInteger(blob.blob.size)||
        blob.blob.size>65536)throw Error('Ticket store unavailable.');
      const value=await new Response(blob.stream).json();
      const after=await metadata(key);
      if(after?.etag===before.etag && after?.pathname===key)
        return {etag:before.etag,value};
    }
    throw Error('Concurrent ticket rotation; retry from current state.');
  }
  return { read, async compareAndSet(key,etag,value){
    try {
      await put(key,JSON.stringify(value),{
        ...options(),addRandomSuffix:false,contentType:'application/json',
        allowOverwrite:etag!==null,...(etag===null?{}:{ifMatch:etag}),
      });
      return true;
    } catch(error){
      if(BlobPreconditionFailedError&&error instanceof BlobPreconditionFailedError)return false;
      if(BlobAlreadyExistsError&&error instanceof BlobAlreadyExistsError&&etag===null)return false;
      if(etag===null&&(await read(key))!==null)return false;
      throw error;
    }
  }};
}
