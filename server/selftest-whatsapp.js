// Prueba de WhatsApp contra un servidor local con una empresa w1 que tiene wa_phone_id=PH1 (ver LEEME)
const B="http://localhost:3311";const crypto=require("crypto");
const call=(tok,m,u,b)=>fetch(B+u,{method:m,headers:{"Content-Type":"application/json",...(tok?{Authorization:"Bearer "+tok}:{})},body:b?JSON.stringify(b):undefined}).then(async r=>({s:r.status,b:await r.json().catch(()=>({}))}));
const ok=(c,m)=>{console.log((c?"✔ ":"✘ ")+m);if(!c)process.exitCode=1};
const post=(o)=>{const body=JSON.stringify(o);return fetch(B+"/webhooks/meta",{method:"POST",headers:{"Content-Type":"application/json","X-Hub-Signature-256":"sha256="+crypto.createHmac("sha256","clave-meta-prueba").update(body).digest("hex")},body})};
(async()=>{
 const P=(await call(null,"POST","/api/auth/login",{email:"proveedor@prueba.co",password:"Prueba12345"})).b.token;
 await call(P,"PUT","/api/doc",{path:"tenants/w1",data:{name:"Wa Uno",plan:"pro",status:"activo",interna:true,createdAt:Date.now()}});
 await call(P,"PUT","/api/doc",{path:"tenants/w1/config/main",data:{company:"Wa Uno",autoReply:true,faqs:[{q:"¿Cuánto cuesta?",a:"Cuesta $10.000."}]}});
 await call(P,"PUT","/api/doc",{path:"tenants/w1/config/connections",data:{whatsapp:{status:"activo",data:{}}}});

 const r=await post({object:"whatsapp_business_account",entry:[{id:"WABA1",changes:[{field:"messages",value:{metadata:{phone_number_id:"PH1"},contacts:[{wa_id:"573001112233",profile:{name:"Ana Prueba"}}],messages:[{from:"573001112233",id:"wamid.1",type:"text",text:{body:"Hola, ¿cuánto cuesta?"}}]}}]}]});
 ok(r.status===200,"webhook de WhatsApp aceptado");
 await new Promise(x=>setTimeout(x,4000));
 const L=(await call(P,"GET","/api/col?path=tenants/w1/leads")).b.docs||[];
 const l=L[0]&&L[0].data; ok(l&&l.channel==="whatsapp"&&l.phone==="3001112233"&&l.name==="Ana Prueba","prospecto creado desde WhatsApp con nombre y celular");
 console.log(JSON.stringify((l&&l.messages||[]).map(m=>[m.from,String(m.text).slice(0,50),m.d])));
 const r2=await post({object:"whatsapp_business_account",entry:[{changes:[{field:"messages",value:{metadata:{phone_number_id:"PH1"},messages:[{from:"573001112233",id:"wamid.1",type:"text",text:{body:"Hola, ¿cuánto cuesta?"}}]}}]}]});
 await new Promise(x=>setTimeout(x,2000));
 const l2=((await call(P,"GET","/api/col?path=tenants/w1/leads")).b.docs||[])[0].data; ok(l2.messages.filter(m=>m.from==="cliente").length===1,"el mismo aviso repetido no duplica el mensaje");
 const bad=await fetch(B+"/webhooks/meta",{method:"POST",headers:{"Content-Type":"application/json","X-Hub-Signature-256":"sha256=00"},body:"{}"}); ok(bad.status===401,"aviso sin firma de Meta rechazado");
 const e=await call(P,"GET","/api/wa/estado?tid=w1"); ok(e.s===200&&e.b.conectado===true&&e.b.listo===false,"estado de WhatsApp: conectado, falta habilitar la app");
})();
