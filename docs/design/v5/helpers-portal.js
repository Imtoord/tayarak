// Portal mockup helpers (needs helpers.js first).
const M=[['receipt_long','الطلبات','2'],['restaurant_menu','المنيو'],['local_offer','العروض'],['chat_bubble_outline','رسايل العملاء','1'],['star_border','التقييمات'],['undo','المرتجعات'],['bar_chart','المبيعات'],['account_balance_wallet','كشف البضاعة'],['schedule','مواعيد الشغل'],['settings','إعدادات المحل']];
const A=[['التشغيل',[['dashboard','نظرة عامة'],['alt_route','التوزيع','2'],['receipt_long','الطلبات'],['shopping_bag','خدمات تانية']]],['العملاء',[['headset_mic','خدمة العملاء','3'],['undo','الإلغاءات والمرتجعات'],['reviews','التقييمات']]],['الفلوس',[['fact_check','المراجعة المحاسبية'],['handshake','تسويات المندوبين'],['storefront','مبيعات المحلات']]],['الناس',[['store','المحلات'],['delivery_dining','المندوبين'],['how_to_reg','طلبات الانضمام','4'],['manage_accounts','الحسابات']]],['الإعدادات',[['map','المناطق والخدمات'],['sell','الأسعار والحدود'],['campaign','العروض والبانرات']]],['النظام',[['monitor_heart','صحة النظام'],['history','سجل المراجعة']]]];
const sideM=on=>`<div class="side"><div class="logo">طيارك<small>للمحلات</small></div>${M.map((x,i)=>`<a class="${i==on?'on':''}">${mi(x[0])}${x[1]}${x[2]?`<em>${x[2]}</em>`:''}</a>`).join('')}<div class="sp"></div><a>${mi('help_outline')}مساعدة</a><a>${mi('logout')}خروج</a></div>`;
const sideA=on=>`<div class="side" style="padding-top:14px;gap:0"><div class="logo" style="padding-bottom:6px">طيارك<small>الإدارة</small></div>${A.map(g=>`<div style="font-size:11px;font-weight:800;color:#9a9aa3;padding:9px 12px 3px">${g[0]}</div>`+g[1].map(x=>`<a class="${x[1]==on?'on':''}" style="height:34px;font-size:13.5px">${mi(x[0],'','font-size:19px')}${x[1]}${x[2]?`<em>${x[2]}</em>`:''}</a>`).join('')).join('')}</div>`;
const desk=(id,t,d,body)=>`<figure><div class="desk shot" id="${id}">${body}</div><figcaption>${t}<small style="max-width:1000px">${d}</small></figcaption></figure>`;
const hd=(t,x='')=>`<div class="hd"><h2>${t}</h2>${x}</div>`;
const srch=(t,w=260)=>`<div class="search" style="margin:0;width:${w}px;height:40px;background:var(--bg)">${mi('search')}${t}</div>`;
const bell=`<div class="ic">${mi('notifications_none')}<i class="dot"></i></div>`;
const reg=`<div class="chip o">${mi('location_on','','font-size:17px')}ديروط${mi('expand_more','','font-size:18px')}</div>`;
const tbl=(h,rows,st='')=>`<table class="tbl" style="${st}"><tr>${h.map(x=>`<th>${x}</th>`).join('')}</tr>${rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;
const code=c=>`<b style="direction:ltr;display:inline-block">${c}</b>`;
const b1=(t,o)=>`<div class="btn s ${o||''}" style="display:inline-flex;height:34px">${t}</div>`;
const body=c=>`<div style="padding:20px 24px;display:flex;flex-direction:column;gap:16px;min-height:0;flex:1">${c}</div>`;
const tabs=(a,on=0)=>`<div class="tabs" style="padding:0;border:0;gap:6px">${a.map((x,i)=>`<span class="chip ${i==on?'on':'o'}" style="height:34px">${x}</span>`).join('')}</div>`;
const sw=(on)=>`<div class="sw sm ${on?'':'off'}" style="display:inline-block;vertical-align:middle"></div>`;
const av=(l,c='e')=>`<div class="ph ${c}" style="width:36px;height:36px;border-radius:50%;font-family:Cairo;font-weight:800;font-size:14px;color:#1E40AF;display:inline-grid;vertical-align:middle">${l}</div>`;
