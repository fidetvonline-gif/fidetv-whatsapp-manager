import{ensureSchema}from"../_lib/core.js";
export async function onRequestGet({env}){
 let dbConnected=false,contacts=null;
 if(env.DB){try{await ensureSchema(env.DB);
  const r=await env.DB.prepare("SELECT COUNT(*) n FROM contacts").first();
  dbConnected=true;contacts=r.n}catch{dbConnected=false}}
 return Response.json({ok:true,service:"fidetv-whatsapp-manager",dbConnected,contacts,
  webhookConfigured:Boolean(env.WHATSAPP_VERIFY_TOKEN),
  apiConnected:Boolean(env.WHATSAPP_ACCESS_TOKEN&&env.WHATSAPP_PHONE_NUMBER_ID)})}
