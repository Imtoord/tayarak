// Shared helpers for the design-v5 mockup pages.
const mi=(n,c='',s='')=>`<i class="mi ${c}" style="${s}">${n}</i>`;
const rate=(r,n)=>`<span class="rate">${mi('star','f')}${r} <em>(${n})</em></span>`;
const ph=(e,c='a',s='')=>`<div class="ph ${c}" style="${s}">${e}</div>`;
const sb=`<div class="sb"><span>9:41</span><span>${mi('signal_cellular_alt')}${mi('wifi')}${mi('battery_full')}</span></div>`;
const nav=a=>`<div class="nav">${[['home','الرئيسية'],['local_offer','عروض'],['receipt_long','طلباتي'],['person','حسابي']].map((x,i)=>`<div class="${i==a?'on':''}">${mi(x[0])}${x[1]}</div>`).join('')}</div>`;
const dot='<i class="s"></i>';
const meta=(t,f)=>`<div class="meta">${mi('schedule')}${t} د${dot}${mi('delivery_dining')}توصيل ${f} ج.م</div>`;
const phone=(id,t,d,body)=>`<figure><div class="phone shot" id="${id}">${sb}${body}</div><figcaption>${t}<small>${d}</small></figcaption></figure>`;
const bar=(t,x='')=>`<div class="bar"><div class="ic">${mi('arrow_forward')}</div><h2>${t}</h2>${x}</div>`;
const li=(i,t,s,x)=>`<div class="li">${mi(i,'l')}<div style="flex:1">${t}${s?`<small>${s}</small>`:''}</div>${x||mi('chevron_left','l','font-size:20px')}</div>`;
const fld=(i,l,v,on,x='')=>`<div class="field ${on?'on':''}" style="margin-top:12px">${i?mi(i,'mut'):''}<div style="flex:1"><small>${l}</small><b>${v}</b></div>${x}</div>`;
const foot=b=>`<div class="pad" style="padding-top:10px;padding-bottom:16px;border-top:1px solid var(--line)">${b}</div>`;
const steps3=n=>`<div style="display:flex;gap:5px;margin:4px 0 6px">${[1,2,3].map(i=>`<i style="flex:1;height:5px;border-radius:3px;background:${i<=n?'var(--red)':'#E3E3E8'}"></i>`).join('')}</div>`;
const prog=n=>`<div style="display:flex;gap:5px">${[1,2,3,4].map(i=>`<i style="flex:1;height:5px;border-radius:3px;background:${i<=n?'var(--red)':'#E3E3E8'}"></i>`).join('')}</div>`;
const map=(route='',h=560)=>`<svg viewBox="0 0 390 ${h}" preserveAspectRatio="xMidYMid slice"><rect width="390" height="${h}" fill="#EEF2EE"/><rect x="250" y="40" width="110" height="90" rx="14" fill="#D5EBD3"/><rect x="20" y="330" width="90" height="120" rx="14" fill="#D5EBD3"/><path d="M-10 250 C80 230 160 275 400 240" stroke="#C9DDF2" stroke-width="26" fill="none"/><g stroke="#fff" stroke-width="13" fill="none" stroke-linecap="round"><path d="M-10 130 H400"/><path d="M-10 390 H400"/><path d="M-10 500 H400"/><path d="M70 -10 V570"/><path d="M200 -10 V570"/><path d="M320 -10 V570"/><path d="M-10 40 L400 190" stroke-width="8"/><path d="M130 570 L290 -10" stroke-width="8"/></g>${route}</svg>`;
const chk=(on,t,s='')=>`<div class="row" style="align-items:flex-start;${s}">${mi(on?'check_box':'check_box_outline_blank','',`font-size:24px;color:${on?'var(--red)':'#B9B9C2'}`)}<span style="flex:1;font-size:13px">${t}</span></div>`;
const stars=(n,sz=34)=>`<div style="direction:ltr;display:flex;gap:4px;justify-content:center">${[1,2,3,4,5].map(i=>mi(i<=n?'star':'star_border',i<=n?'f':'',`font-size:${sz}px;color:${i<=n?'var(--gold)':'#C9C9D1'}`)).join('')}</div>`;
