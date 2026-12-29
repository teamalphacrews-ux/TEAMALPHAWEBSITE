'use strict';
// Exercise the real Express stack, including express.raw, JSON parsers, auth,
// status codes and response serialization, without opening any TCP socket.
const {IncomingMessage,ServerResponse}=require('node:http');
const {Duplex} = require('node:stream');
const {safe} = require('../services/connectStore');
module.exports = function request(demo, path, body, session = 0, extra = {}) {
  safe();
  return new Promise((resolve,reject)=>{
    const stream=new Duplex({read(){},write(_,enc,done){done();}});
    Object.assign(stream,{localPort:19442,remoteAddress:'127.0.0.1'});
    const req=new IncomingMessage(stream);
    req.method=body===undefined?'GET':'POST';
    req.url='/api/studio-connect'+path;
    const raw=typeof body==='string'?body:JSON.stringify(body);
    req.headers={host:'127.0.0.1:19442','x-demo-session':demo.keys[session] || 'invalid',...extra};
    if (raw!==undefined) Object.assign(req.headers,{'content-type':'application/json','content-length':String(Buffer.byteLength(raw))});
    req.httpVersion='1.1';req.httpVersionMajor=1;req.httpVersionMinor=1;
    const res=new ServerResponse(req);
    const chunks=[];
    res.write=chunk=>{if (chunk) chunks.push(Buffer.from(chunk));return true;};
    res.end=chunk=>{
      if (chunk) chunks.push(Buffer.from(chunk));
      const source=Buffer.concat(chunks).toString();
      const json=res.getHeader('content-type')?.includes('application/json');
      try {resolve({status:res.statusCode,body:json?JSON.parse(source):source});}
      catch(error){reject(error);}
      return res;
    };
    req.on('error',reject);
    res.on('error',reject);
    demo.app.handle(req,res);
    if (raw!==undefined) req.push(Buffer.from(raw));
    req.push(null);
  });
};
