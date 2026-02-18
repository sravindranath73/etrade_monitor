/**
 * app.js - E*TRADE Account Monitor Frontend v5.22.2-web.2
 * Full data rendering for all tabs
 */
const {createElement:h,useState,useEffect,useMemo,useCallback,useRef,Fragment}=React;

// ── API CLIENT ──
const api={
    async _f(url,o={}){try{const r=await fetch(url,{headers:{'Content-Type':'application/json'},...o});return await r.json();}catch(e){return{success:false,error:e.message};}},
    getConfig:()=>api._f('/api/config'),
    getStatus:a=>api._f(`/api/status/${a}`),
    startAuth:a=>api._f(`/api/auth/${a}/start`,{method:'POST'}),
    completeAuth:(a,c)=>api._f(`/api/auth/${a}/complete`,{method:'POST',body:JSON.stringify({verifierCode:c})}),
    getBalances:a=>api._f(`/api/balances/${a}`),
    getPositions:a=>api._f(`/api/positions/${a}`),
    getLots:a=>api._f(`/api/lots/${a}`),
    getOrders:(a,d,s)=>api._f(`/api/orders/${a}?days=${d||30}&status=${s||'EXECUTED,OPEN'}`),
    getActiveSpreads:a=>api._f(`/api/spreads/${a}/active`),
    getClosedSpreads:(a,f)=>api._f(`/api/spreads/${a}/closed?${new URLSearchParams(f||{})}`),
    getSpreadLogs:(a,id)=>api._f(`/api/spreads/${a}/logs/${id}`),
    setSpreadMargin:(a,id,v)=>api._f(`/api/spreads/${a}/margin/${id}`,{method:'POST',body:JSON.stringify({marginValue:v})}),
    addSpreadNote:(a,id,n)=>api._f(`/api/spreads/${a}/note/${id}`,{method:'POST',body:JSON.stringify({note:n})}),
    getOptionChains:(a,sym,y,m,d)=>{let u=`/api/option-chains/${a}?symbol=${sym||'NDX'}`;if(y)u+=`&expiryYear=${y}`;if(m)u+=`&expiryMonth=${m}`;if(d)u+=`&expiryDay=${d}`;return api._f(u);},
    getOptionExpiries:(a,sym)=>api._f(`/api/option-expiries/${a}?symbol=${sym||'NDX'}`),
    getOptionChainsBundle:(a)=>api._f(`/api/option-chains-bundle/${a}`),
    getQuote:(a,syms)=>api._f(`/api/quote/${a}?symbols=${syms}`),
    previewOrder:(a,p)=>api._f(`/api/orders/${a}/preview`,{method:'POST',body:JSON.stringify(p)}),
    placeOrder:(a,p,ids)=>api._f(`/api/orders/${a}/place`,{method:'POST',body:JSON.stringify({orderPayload:p,previewIds:ids})}),
    queryData:(a,sql)=>api._f(`/api/query/${a}/data`,{method:'POST',body:JSON.stringify({sql})}),
    querySpreads:(a,sql)=>api._f(`/api/query/${a}/spreads`,{method:'POST',body:JSON.stringify({sql})}),
    getLogs:a=>api._f(`/api/logs/${a}`),
    refresh:a=>api._f(`/api/refresh/${a}`,{method:'POST'}),
};
window.etradeApi=api;

// ── WEBSOCKET ──
class WS{constructor(){this.ws=null;this.cbs=new Map();this.ra=0;}
connect(){const p=location.protocol==='https:'?'wss:':'ws:';this.ws=new WebSocket(`${p}//${location.host}/ws`);this.ws.onopen=()=>{this.ra=0;this._e('connected',{});};this.ws.onmessage=e=>{try{const m=JSON.parse(e.data);this._e(m.type,m.data);}catch(x){}};this.ws.onclose=()=>{this._e('disconnected',{});if(this.ra<10){this.ra++;setTimeout(()=>this.connect(),2000*Math.pow(1.5,this.ra-1));}}}
on(t,cb){if(!this.cbs.has(t))this.cbs.set(t,new Set());this.cbs.get(t).add(cb);return()=>this.cbs.get(t)?.delete(cb);}
_e(t,d){const s=this.cbs.get(t);if(s)for(const c of s)try{c(d);}catch(e){}}}
const ws=new WS();ws.connect();

// ── CONSTANTS ──
const FOMC=[{d:'2026-01-28',l:'Jan 28'},{d:'2026-03-18',l:'Mar 18'},{d:'2026-05-06',l:'May 6'},{d:'2026-06-17',l:'Jun 17'},{d:'2026-07-29',l:'Jul 29'},{d:'2026-09-16',l:'Sep 16'},{d:'2026-10-28',l:'Oct 28'},{d:'2026-12-09',l:'Dec 9'}];
const HOL=[{d:'2026-01-01',l:"New Year's"},{d:'2026-01-19',l:'MLK Day'},{d:'2026-02-16',l:"Presidents Day"},{d:'2026-04-03',l:'Good Friday'},{d:'2026-05-25',l:'Memorial Day'},{d:'2026-06-19',l:'Juneteenth'},{d:'2026-09-07',l:'Labor Day'},{d:'2026-11-26',l:'Thanksgiving'},{d:'2026-12-25',l:'Christmas'}];
const TABS=['Spreads','Trade History','Lots','Orders','Order Entry','Option Chains','Calendar Spreads','Analysis','API Log','Raw Data','Query DB'];

// ── FORMAT UTILITIES ──
function fmt(v){if(v==null||isNaN(v))return'—';const a=Math.abs(v),s=a.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});return v<0?`-$${s}`:`$${s}`;}
function fmtPct(v){return v==null||isNaN(v)?'—':`${Number(v).toFixed(2)}%`;}
function fmtInt(v){return v==null||isNaN(v)?'—':Number(v).toLocaleString('en-US',{maximumFractionDigits:0});}
function fmtPrice(v){if(v==null||isNaN(v))return'—';return Number(v).toFixed(2);}
function daysUntil(ds){if(!ds)return null;const n=new Date();n.setHours(0,0,0,0);return Math.round((new Date(ds)-n)/864e5);}
function getNextFOMC(){for(const f of FOMC){const d=daysUntil(f.d);if(d!=null&&d>=0&&d<=60)return{...f,days:d};}return null;}
function getNextHoliday(){for(const x of HOL){const d=daysUntil(x.d);if(d!=null&&d>=0&&d<=21)return{...x,days:d};}return null;}
function colorVal(v){return v==null||isNaN(v)?'#889':v>0?'#28a745':v<0?'#dc3545':'#889';}

// ── STYLES ──
const C={bg:'#0a0a1a',card:'#111128',border:'#1e1e3e',accent:'#00d4ff',green:'#28a745',red:'#dc3545',muted:'#667',text:'#e0e0e0',hdr:'linear-gradient(135deg,#0f3460,#16213e)'};
const thS={background:'#16163a',color:'#8899bb',padding:'6px 8px',textAlign:'left',fontWeight:600,borderBottom:'2px solid #2a2a5e',whiteSpace:'nowrap',fontSize:10,textTransform:'uppercase',letterSpacing:0.5,position:'sticky',top:0,zIndex:1};
const thR={...thS,textAlign:'right'};
const tdS={padding:'5px 8px',borderBottom:'1px solid #1e1e3e',whiteSpace:'nowrap',fontSize:11};
const tdR={...tdS,textAlign:'right'};
const btnS={background:'#007bff',color:'#fff',border:'none',borderRadius:4,padding:'5px 14px',cursor:'pointer',fontWeight:600,fontSize:11,fontFamily:'inherit'};
const inpS={background:'#1a1a3e',border:'1px solid #2a2a5e',borderRadius:4,color:'#e0e0e0',padding:'5px 8px',fontFamily:'inherit',fontSize:11};
const badgeS={background:C.red,color:'#fff',padding:'1px 6px',borderRadius:3,fontWeight:700,fontSize:10};

// ═══════════════════════════════════════════════
// OPTION CHAINS VIEW (full rendering)
// ═══════════════════════════════════════════════
// Module-level cache for option chains (persists across tab switches)
const _ocCache={allChains:[],expiries:[],underlyingPrice:null,sym:'NDX',loaded:false,expandedSections:{}};

function OptionChainsView({acct}){
    const [strikeFilter,setStrikeFilter]=useState(2000);
    const [expandedSections,setExpandedSections]=useState(_ocCache.expandedSections||{});
    // Force re-render when cache updates
    const [rev,setRev]=useState(0);

    // Poll _ocCache for updates from server refresh
    useEffect(()=>{
        let lastRev=_ocCache._rev||0;
        const iv=setInterval(()=>{
            const curRev=_ocCache._rev||0;
            if(curRev!==lastRev){lastRev=curRev;setRev(curRev);}
        },1000);
        return()=>clearInterval(iv);
    },[]);

    // Sync expanded state to cache
    useEffect(()=>{_ocCache.expandedSections=expandedSections;},[expandedSections]);

    const allChains=_ocCache.allChains||[];
    const expiries=_ocCache.expiries||[];
    const underlyingPrice=_ocCache.underlyingPrice;
    const sym=_ocCache.sym||'NDX';

    // Manual fetch: user can still pick a specific max expiry
    const [selExp,setSelExp]=useState('');
    const [loading,setLoading]=useState(false);
    const [loadMsg,setLoadMsg]=useState('');

    async function handleFetch(){
        if(!selExp||!expiries.length)return;
        setLoading(true);
        const[y,m,d]=selExp.split('-').map(Number);
        const maxExp=expiries.find(x=>x.year===y&&x.month===m&&x.day===d);
        const cutoff=maxExp?new Date(maxExp.year,maxExp.month-1,maxExp.day):new Date();
        const toFetch=expiries.filter(x=>new Date(x.year,x.month-1,x.day)<=cutoff);
        const results=[];let price=null;
        for(let i=0;i<toFetch.length;i++){
            const x=toFetch[i];
            setLoadMsg(`Fetching ${i+1}/${toFetch.length}: ${x.month}/${x.day}/${x.year}`);
            try{
                const r=await api.getOptionChains(acct,sym,x.year,x.month,x.day);
                if(r.success&&r.data){
                    let pairs=r.data.OptionPair||r.data.OptionChainResponse?.OptionPair||[];
                    if(!Array.isArray(pairs))pairs=[pairs];
                    if(!price){price=r.data.QuoteData?.All?.lastTrade||r.data.nearPrice||null;}
                    const label=`${String(x.month).padStart(2,'0')}/${String(x.day).padStart(2,'0')}/${x.year}${x.expiryType?' ('+x.expiryType+')':''}`;
                    results.push({expiryDate:x,expiryLabel:label,optionPairs:pairs.filter(Boolean)});
                }
            }catch(e){console.error('Option chain fetch error:',e);}
            if(i<toFetch.length-1)await new Promise(r=>setTimeout(r,300));
        }
        _ocCache.allChains=results;_ocCache.underlyingPrice=price||underlyingPrice;
        _ocCache.loaded=true;_ocCache._rev=(_ocCache._rev||0)+1;
        setLoading(false);setLoadMsg('');
    }

    function filterPairs(pairs){
        if(!underlyingPrice||strikeFilter===0)return pairs;
        return pairs.filter(p=>{
            const c=p.Call||p.call;const pt=p.Put||p.put;
            const s=parseFloat((c||pt)?.strikePrice);
            return!isNaN(s)&&Math.abs(s-underlyingPrice)<=strikeFilter;
        });
    }
    function getATM(pairs){
        if(!underlyingPrice||!pairs.length)return null;
        let closest=null,minD=Infinity;
        for(const p of pairs){const s=parseFloat((p.Call||p.Put)?.strikePrice);if(!isNaN(s)&&Math.abs(s-underlyingPrice)<minD){minD=Math.abs(s-underlyingPrice);closest=s;}}
        return closest;
    }

    function collapseAll(){const ex={};allChains.forEach((_,i)=>{ex[i]=false;});setExpandedSections(ex);}
    function expandAll(){const ex={};allChains.forEach((_,i)=>{ex[i]=true;});setExpandedSections(ex);}

    const totalStrikes=allChains.reduce((s,c)=>s+filterPairs(c.optionPairs).length,0);
    const anyExpanded=Object.values(expandedSections).some(v=>v);

    return h('div',null,
        h('div',{style:{display:'flex',gap:10,marginBottom:12,alignItems:'center',flexWrap:'wrap'}},
            h('span',{style:{color:C.accent,fontWeight:700,fontSize:12}},sym),
            expiries.length>0&&h('select',{style:{...inpS,minWidth:140},value:selExp,onChange:e=>setSelExp(e.target.value)},
                h('option',{value:''},'Select max expiry...'),
                expiries.map((x,i)=>{const v=`${x.year}-${String(x.month).padStart(2,'0')}-${String(x.day).padStart(2,'0')}`;return h('option',{key:i,value:v},`${x.month}/${x.day}/${x.year}${x.expiryType?' ('+x.expiryType+')':''}`);}),
            ),
            selExp&&h('button',{style:{...btnS,background:C.green},onClick:handleFetch,disabled:loading},loading?loadMsg:'Fetch Chains'),
            h('select',{style:inpS,value:strikeFilter,onChange:e=>setStrikeFilter(Number(e.target.value))},
                h('option',{value:0},'All Strikes'),[100,250,500,1000,2000].map(v=>h('option',{key:v,value:v},`\u00B1${v} from ATM`))),
            allChains.length>0&&h('button',{style:{...btnS,fontSize:10,padding:'3px 10px'},onClick:anyExpanded?collapseAll:expandAll},anyExpanded?'Collapse All':'Expand All'),
            underlyingPrice&&h('span',{style:{color:C.accent,fontWeight:700,fontSize:12}},`$${underlyingPrice.toFixed(2)}`),
            allChains.length>0&&h('span',{style:{color:'#889',fontSize:11}},`${allChains.length} expiries, ${totalStrikes} strikes`),
            _ocCache.timestamp&&h('span',{style:{color:'#556',fontSize:10}},`Updated: ${new Date(_ocCache.timestamp).toLocaleTimeString()}`),
        ),
        loading&&h('div',{style:{color:'#5dade2',padding:20,textAlign:'center'}},loadMsg||'Loading...'),
        allChains.length>0?h('div',{style:{overflowY:'auto',maxHeight:'calc(100vh - 300px)'}},
            allChains.map((chain,ci)=>{
                const fp=filterPairs(chain.optionPairs);if(!fp.length)return null;
                const atm=getATM(fp);const isExp=expandedSections[ci];
                const ex=chain.expiryDate;const expD=new Date(ex.year,ex.month-1,ex.day);
                const dte=Math.ceil((expD-Date.now())/864e5);
                return h('div',{key:ci,style:{marginBottom:4}},
                    h('div',{style:{background:'#1a1a3e',padding:'6px 12px',cursor:'pointer',display:'flex',justifyContent:'space-between',alignItems:'center',borderRadius:isExp?'6px 6px 0 0':'6px',border:'1px solid #2a2a5e'},
                        onClick:()=>setExpandedSections(p=>({...p,[ci]:!p[ci]}))},
                        h('span',{style:{color:C.accent,fontWeight:700,fontSize:12}},chain.expiryLabel,h('span',{style:{color:'#889',fontWeight:400,marginLeft:8}},`${dte}d | ${fp.length} strikes`)),
                        h('span',{style:{color:'#889',fontSize:14}},isExp?'\u25B2':'\u25BC'),
                    ),
                    isExp&&h('div',{style:{border:'1px solid #2a2a5e',borderTop:'none',borderRadius:'0 0 6px 6px',overflow:'auto'}},
                        h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:10}},
                            h('thead',null,
                                h('tr',null,
                                    h('th',{colSpan:6,style:{...thR,color:'#66bb6a',textAlign:'center',fontSize:11,borderBottom:'2px solid #66bb6a'}},'CALL'),
                                    h('th',{style:{...thS,textAlign:'center',background:'#1a2a4a',fontSize:11}},''),
                                    h('th',{colSpan:6,style:{...thR,color:'#ef5350',textAlign:'center',fontSize:11,borderBottom:'2px solid #ef5350'}},'PUT'),
                                ),
                                h('tr',null,
                                    h('th',{style:{...thR,color:'#66bb6a',fontSize:10}},'Bid'),h('th',{style:{...thR,color:'#66bb6a',fontSize:10}},'Ask'),
                                    h('th',{style:{...thR,color:'#66bb6a',fontSize:10}},'Last'),h('th',{style:{...thR,color:'#66bb6a',fontSize:10}},'Vol'),
                                    h('th',{style:{...thR,color:'#66bb6a',fontSize:10}},'OI'),h('th',{style:{...thR,color:'#66bb6a',fontSize:10}},'IV'),
                                    h('th',{style:{...thS,textAlign:'center',background:'#1a2a4a',fontSize:11}},'Strike'),
                                    h('th',{style:{...thR,color:'#ef5350',fontSize:10}},'Bid'),h('th',{style:{...thR,color:'#ef5350',fontSize:10}},'Ask'),
                                    h('th',{style:{...thR,color:'#ef5350',fontSize:10}},'Last'),h('th',{style:{...thR,color:'#ef5350',fontSize:10}},'Vol'),
                                    h('th',{style:{...thR,color:'#ef5350',fontSize:10}},'OI'),h('th',{style:{...thR,color:'#ef5350',fontSize:10}},'IV'),
                                ),
                            ),
                            h('tbody',null,fp.map((pair,pi)=>{
                                const call=pair.Call||pair.call||{};const put=pair.Put||pair.put||{};
                                const strike=parseFloat(call.strikePrice||put.strikePrice);
                                const isATM=atm&&Math.abs(strike-atm)<0.01;
                                const isCallITM=underlyingPrice&&strike<underlyingPrice;
                                const isPutITM=underlyingPrice&&strike>underlyingPrice;
                                const bg=isATM?'#1a2a4a':pi%2===0?'#111128':'#0d0d20';
                                const oc=(d,f)=>{const v=d?.[f];return v!=null?'$'+parseFloat(v).toFixed(2):'\u2014';};
                                const oi=(d,f)=>{const v=d?.[f];return v!=null?parseInt(v).toLocaleString():'\u2014';};
                                const iv=(d)=>{const v=d?.iv;return v!=null?(v*100).toFixed(1)+'%':'\u2014';};
                                const cBg=isCallITM?{background:'rgba(40,167,69,0.08)'}:{};
                                const pBg=isPutITM?{background:'rgba(220,53,69,0.08)'}:{};
                                return h('tr',{key:pi,style:{background:bg,borderLeft:isATM?'3px solid #ffc107':'3px solid transparent'}},
                                    h('td',{style:{...tdR,...cBg}},oc(call,'bid')),h('td',{style:{...tdR,...cBg}},oc(call,'ask')),
                                    h('td',{style:{...tdR,...cBg}},oc(call,'lastPrice')),h('td',{style:{...tdR,...cBg}},oi(call,'volume')),
                                    h('td',{style:{...tdR,...cBg}},oi(call,'openInterest')),h('td',{style:{...tdR,...cBg,color:'#aaa'}},iv(call)),
                                    h('td',{style:{...tdS,textAlign:'center',fontWeight:700,color:isATM?'#ffc107':C.accent,background:'#0d1530',fontSize:11}},'$'+parseInt(strike)),
                                    h('td',{style:{...tdR,...pBg}},oc(put,'bid')),h('td',{style:{...tdR,...pBg}},oc(put,'ask')),
                                    h('td',{style:{...tdR,...pBg}},oc(put,'lastPrice')),h('td',{style:{...tdR,...pBg}},oi(put,'volume')),
                                    h('td',{style:{...tdR,...pBg}},oi(put,'openInterest')),h('td',{style:{...tdR,...pBg,color:'#aaa'}},iv(put)),
                                );
                            })),
                        ),
                    ),
                );
            }),
        ):!loading&&h('div',{style:{color:'#556',padding:40,textAlign:'center'}},_ocCache.loaded?'No data in range.':'Waiting for option chains data from server...'),
    );
}


// ═══════════════════════════════════════════════
// SPREADS VIEW (computed from lots + orders, matching reference app)
// ═══════════════════════════════════════════════
function SpreadsView({lots,orders,positions,marginData,acct,displayConfig}){
    // Configurable spacing from config.ini [DISPLAY] section
    const perValWidth=parseInt(displayConfig?.spreads_per_value_width)||10;
    const totalsPad=parseInt(displayConfig?.spreads_totals_pad)||12;
    const headingPad=parseInt(displayConfig?.spreads_heading_pad)||12;
    const padR='\u00A0'.repeat(headingPad);// non-breaking spaces for heading
    const totPadR='\u00A0'.repeat(totalsPad);// non-breaking spaces for totals
    const [expanded,setExpanded]=useState({});
    const [showFilter,setShowFilter]=useState(false);
    const [filter,setFilter]=useState({showCalls:true,showPuts:true,ageMin:null,ageMax:null,expiryMin:null,expiryMax:null});
    const [filterDraft,setFilterDraft]=useState({showCalls:true,showPuts:true,ageMin:'',ageMax:'',expiryMin:'',expiryMax:''});
    const [showChart,setShowChart]=useState(true);
    const chartRef=useRef(null);
    const [chartWidth,setChartWidth]=useState(900);

    // Track chart container width via ResizeObserver (survives tab switches)
    useEffect(()=>{
        if(!chartRef.current)return;
        const ro=new ResizeObserver(entries=>{
            for(const e of entries){const w=e.contentRect.width;if(w>100)setChartWidth(w-40);}
        });
        ro.observe(chartRef.current);
        // Also set immediately if already visible
        const w=chartRef.current.clientWidth;
        if(w>100)setChartWidth(w-40);
        return()=>ro.disconnect();
    });

    // Helpers
    function getSymbol(lot){const p=lot._position||{};return p.symbolDescription||p.Product?.symbol||'N/A';}
    function isShortPos(lot){const p=lot._position||{};return p.quantity!=null&&p.quantity<0;}
    function getMktPrice(lot){const p=lot._position||{};return(p.quantity&&p.marketValue)?Math.abs(p.marketValue)/Math.abs(p.quantity)/100:0;}
    function getMktValue(lot){return(lot._position||{}).marketValue||0;}
    function parseExpTime(sym){
        const months={Jan:0,Feb:1,Mar:2,Apr:3,May:4,Jun:5,Jul:6,Aug:7,Sep:8,Oct:9,Nov:10,Dec:11};
        const m=sym.match(/(\w{3})\s+(\d{1,2})\s+'(\d{2})/);
        if(!m||months[m[1]]==null)return 0;
        return new Date(2000+parseInt(m[3]),months[m[1]],parseInt(m[2])).getTime();
    }
    function parseOptType(sym){const m=sym.match(/(Put|Call)\s*$/i);return m?m[1].toUpperCase():null;}
    function parseStrike(sym){const m=sym.match(/\$(\d+)/);return m?parseInt(m[1]):0;}
    function fmtExpShort(sym){
        const m=sym.match(/(\w{3})\s+(\d{1,2})/);
        if(!m)return'---';
        const months={Jan:1,Feb:2,Mar:3,Apr:4,May:5,Jun:6,Jul:7,Aug:8,Sep:9,Oct:10,Nov:11,Dec:12};
        return`${months[m[1]]||0}/${parseInt(m[2])}`;
    }
    function fmtVal(v){if(v==null)return'---';return(v<0?'-$':'$')+Math.abs(v).toFixed(0);}
    function fmtPr(v){if(v==null)return'---';return(v<0?'-':'')+'$'+Math.abs(v).toFixed(2);}

    // Compute spread age in days from oldest short lot
    function calcAge(shortLots){
        const oldest=shortLots.reduce((o,l)=>{const d=l.acquiredDate;return d&&(!o||d<o)?d:o;},null);
        if(!oldest)return null;
        return Math.floor((Date.now()-new Date(oldest))/864e5);
    }
    // Compute DTE from short expiry time
    function calcDTE(expiryTime){
        if(!expiryTime)return null;
        return Math.ceil((new Date(expiryTime)-Date.now())/864e5);
    }

    // Build spread data
    const spreadData=useMemo(()=>{
        if(!lots||lots.length===0)return[];
        const lotsBySymbol=new Map();
        lots.forEach(lot=>{const sym=getSymbol(lot);if(!lotsBySymbol.has(sym))lotsBySymbol.set(sym,[]);lotsBySymbol.get(sym).push(lot);});
        const shortGroups=[],longGroups=[];
        lotsBySymbol.forEach((lts,sym)=>{
            const short=isShortPos(lts[0]);
            const orderNos=[...new Set(lts.map(l=>l.orderNo).filter(Boolean))];
            const entry={symbol:sym,lots:lts,short,orderNos,expiryTime:parseExpTime(sym),optionType:parseOptType(sym),strike:parseStrike(sym)};
            if(short)shortGroups.push(entry);else longGroups.push(entry);
        });
        shortGroups.sort((a,b)=>a.expiryTime-b.expiryTime);
        const assignments=new Map();const usedLongs=new Set();let counter=1;
        shortGroups.forEach(sd=>{
            const sid=`S${counter}`;assignments.set(sd.symbol,sid);let found=false;
            for(const on of sd.orderNos){if(found)break;
                const order=(orders||[]).find(o=>o.orderId===on||o.orderId===Number(on));if(!order)continue;
                const insts=order.OrderDetail?.[0]?.Instrument||[];
                if(insts.length>=2){for(const inst of insts){
                    if(inst.orderAction==='BUY_OPEN'||inst.orderAction==='BUY'){
                        const ml=longGroups.find(l=>l.symbol===inst.symbolDescription&&!usedLongs.has(l.symbol));
                        if(ml){assignments.set(ml.symbol,sid);usedLongs.add(ml.symbol);found=true;break;}
                    }
                }}
            }
            counter++;
        });
        longGroups.forEach(lg=>{if(!usedLongs.has(lg.symbol))assignments.set(lg.symbol,'S99');});
        const spreads=[];const processed=new Set();
        shortGroups.forEach(sd=>{
            const sid=assignments.get(sd.symbol);if(!sid||processed.has(sid))return;processed.add(sid);
            const sLots=sd.lots;const sQty=sLots.reduce((s,l)=>s+(l.remainingQty||l.quantity||0),0);
            const sTotCost=sLots.reduce((s,l)=>s+((l.price||0)*Math.abs(l.remainingQty||l.quantity||0)),0);
            const sAvg=Math.abs(sQty)>0?sTotCost/Math.abs(sQty):0;
            const sMktPx=getMktPrice(sLots[0]);const sMV=getMktValue(sLots[0]);
            const ml=longGroups.find(l=>assignments.get(l.symbol)===sid);
            let lAvg=0,lMktPx=0,lMV=0,lQty=0,lSym=null,lExpTime=0;
            if(ml){lSym=ml.symbol;lExpTime=ml.expiryTime;const ll=ml.lots;lQty=ll.reduce((s,l)=>s+(l.remainingQty||l.quantity||0),0);
                const lTotCost=ll.reduce((s,l)=>s+((l.price||0)*Math.abs(l.remainingQty||l.quantity||0)),0);
                lAvg=Math.abs(lQty)>0?lTotCost/Math.abs(lQty):0;lMktPx=getMktPrice(ll[0]);lMV=getMktValue(ll[0]);}
            const qty=Math.min(Math.abs(sQty),Math.abs(lQty))||Math.abs(sQty)||Math.abs(lQty);
            const costBasis=-(sAvg-lAvg);const marketPrice=-(sMktPx-lMktPx);
            let gainPct=0;if(Math.abs(costBasis)>0)gainPct=((Math.abs(costBasis)-Math.abs(marketPrice))/Math.abs(costBasis))*100;
            const spreadValue=sMV+lMV;
            const optPrefix=(sd.optionType==='CALL'?'C-':'P-');
            const tradeStr=`${optPrefix}$${sd.strike}-${ml?'$'+ml.strike:'---'} : ${fmtExpShort(sd.symbol)}-${ml?fmtExpShort(ml.symbol):'---'}`;
            const ageDays=calcAge(sLots);const shortDTE=calcDTE(sd.expiryTime);const longDTE=ml?calcDTE(lExpTime):null;
            const oldest=sLots.reduce((o,l)=>{const d=l.acquiredDate;return d&&(!o||d<o)?d:o;},null);
            let ageStr='—';if(oldest){const d=new Date(oldest);ageStr=`${ageDays} (${d.getMonth()+1}/${d.getDate()})`;}
            let dteStr='—';if(lExpTime){const d=new Date(lExpTime);dteStr=`${longDTE} (${d.getMonth()+1}/${d.getDate()})`;}
            const sMarginPC=marginData[sd.symbol]!=null&&Math.abs(sQty)>0?marginData[sd.symbol]/Math.abs(sQty):null;
            const lMarginPC=ml&&marginData[ml.symbol]!=null&&Math.abs(lQty)>0?marginData[ml.symbol]/Math.abs(lQty):null;
            const mps=(sMarginPC||0)+(lMarginPC||0);const tm=(sMarginPC!=null||lMarginPC!=null)?mps*qty:null;
            const totalCost=costBasis*qty*100;
            const gainValue=spreadValue-totalCost;
            spreads.push({sid,tradeStr,type:ml?(sd.strike===ml.strike?'Calendar':'Diagonal'):'Orphan',
                qty,costBasis,totalCost,marketPrice,gainPct,gainValue,spreadValue,ageStr,dteStr,ageDays,shortDTE,longDTE,
                totalMargin:tm,marginPerSpread:tm!=null?mps:null,
                optionType:sd.optionType,strike:sd.strike,shortExpTime:sd.expiryTime,
                hasNoLong:!ml,
                shortLeg:{symbol:sd.symbol,qty:-Math.abs(sQty),cost:sAvg,mkt:sMktPx,expiry:fmtExpShort(sd.symbol),legCost:sAvg*Math.abs(sQty)*100,legMV:sMV},
                longLeg:ml?{symbol:ml.symbol,qty:Math.abs(lQty),cost:lAvg,mkt:lMktPx,expiry:fmtExpShort(ml.symbol),legCost:lAvg*Math.abs(lQty)*100,legMV:lMV}:null,
            });
        });
        return spreads;
    },[lots,orders,marginData]);

    // Apply filter
    const filtered=useMemo(()=>{
        return spreadData.filter(sp=>{
            const isCall=sp.optionType==='CALL';const isPut=sp.optionType==='PUT';
            if(isCall&&!filter.showCalls)return false;
            if(isPut&&!filter.showPuts)return false;
            if(filter.ageMin!=null&&sp.ageDays!=null&&sp.ageDays<filter.ageMin)return false;
            if(filter.ageMax!=null&&sp.ageDays!=null&&sp.ageDays>filter.ageMax)return false;
            if(filter.expiryMax!=null&&sp.longDTE!=null&&sp.longDTE>=filter.expiryMax)return false;
            if(filter.expiryMin!=null&&sp.longDTE!=null&&sp.longDTE<=filter.expiryMin)return false;
            return true;
        });
    },[spreadData,filter]);

    const totalValue=useMemo(()=>filtered.reduce((s,sp)=>s+sp.spreadValue,0),[filtered]);
    const totalMarginSum=useMemo(()=>filtered.reduce((s,sp)=>s+(sp.totalMargin||0),0),[filtered]);
    const totalCostSum=useMemo(()=>filtered.reduce((s,sp)=>s+sp.totalCost,0),[filtered]);
    const totalGainSum=useMemo(()=>filtered.reduce((s,sp)=>s+sp.gainValue,0),[filtered]);

    if(!lots||lots.length===0||spreadData.length===0)
        return h('div',{style:{color:'#556',padding:40,textAlign:'center'}},!lots||lots.length===0?'No lot data available.':'No spreads found.');

    const isFiltered=filtered.length!==spreadData.length;
    const tradeLabel=isFiltered?`Trade (${filtered.length}/${spreadData.length})`:'Trade';

    function openFilter(){
        setFilterDraft({showCalls:filter.showCalls,showPuts:filter.showPuts,
            ageMin:filter.ageMin??'',ageMax:filter.ageMax??'',expiryMin:filter.expiryMin??'',expiryMax:filter.expiryMax??''});
        setShowFilter(true);
    }
    function applyFilter(){
        const f={showCalls:filterDraft.showCalls,showPuts:filterDraft.showPuts,
            ageMin:filterDraft.ageMin===''?null:parseInt(filterDraft.ageMin),ageMax:filterDraft.ageMax===''?null:parseInt(filterDraft.ageMax),
            expiryMin:filterDraft.expiryMin===''?null:parseInt(filterDraft.expiryMin),expiryMax:filterDraft.expiryMax===''?null:parseInt(filterDraft.expiryMax)};
        setFilter(f);setShowFilter(false);
    }
    function clearFilter(){setFilter({showCalls:true,showPuts:true,ageMin:null,ageMax:null,expiryMin:null,expiryMax:null});setShowFilter(false);}

    // ── SVG Visualization ──
    function renderChart(){
        if(!filtered.length)return null;
        const width=Math.max(600,chartWidth);
        const height=500;const pad={top:50,right:100,bottom:60,left:80};
        const cw=width-pad.left-pad.right,ch=height-pad.top-pad.bottom;
        const today=new Date();today.setHours(0,0,0,0);
        let minS=Infinity,maxS=-Infinity,maxExp=today,maxV=0,callVal=0,putVal=0;
        const pts=[];
        filtered.forEach(sp=>{
            if(!sp.shortExpTime)return;
            const s=sp.strike;const exp=new Date(sp.shortExpTime);exp.setHours(0,0,0,0);
            const av=Math.abs(sp.spreadValue);
            minS=Math.min(minS,s);maxS=Math.max(maxS,s);if(exp>maxExp)maxExp=exp;maxV=Math.max(maxV,av);
            if(sp.optionType==='CALL')callVal+=sp.spreadValue;else putVal+=sp.spreadValue;
            pts.push({sid:sp.sid,strike:s,type:sp.optionType,expDate:exp,value:av,shortExp:sp.shortLeg.expiry,longExp:sp.longLeg?.expiry});
        });
        if(!pts.length)return null;
        let yMin=Math.floor(minS/500)*500;if(minS%500===0)yMin-=500;
        let yMax=Math.ceil(maxS/500)*500;if(maxS%500===0)yMax+=500;
        const extExp=new Date(maxExp);extExp.setDate(extExp.getDate()+2);
        const totalDays=Math.max(1,Math.ceil((extExp-today)/864e5));
        const yRange=yMax-yMin||1;
        // Build SVG string
        let svg=`<svg width="${width}" height="${height}" style="font-family:Arial,sans-serif;">`;
        svg+=`<rect x="${pad.left}" y="${pad.top}" width="${cw}" height="${ch}" fill="#0d0d20" stroke="#2a2a5e"/>`;
        // Y grid
        for(let s=yMin;s<=yMax;s+=500){
            const y=pad.top+ch-((s-yMin)/yRange)*ch;
            svg+=`<line x1="${pad.left}" y1="${y}" x2="${pad.left+cw}" y2="${y}" stroke="#1e1e3e" stroke-dasharray="3,3"/>`;
            svg+=`<text x="${pad.left-8}" y="${y+4}" text-anchor="end" font-size="10" fill="#889">$${s}</text>`;
        }
        // X labels (every ~7 days)
        const step=Math.max(1,Math.floor(totalDays/8));
        for(let d=0;d<=totalDays;d+=step){
            const dt=new Date(today.getTime()+d*864e5);const x=pad.left+(d/totalDays)*cw;
            svg+=`<text x="${x}" y="${pad.top+ch+18}" text-anchor="middle" font-size="9" fill="#889">${dt.getMonth()+1}/${dt.getDate()}</text>`;
            svg+=`<line x1="${x}" y1="${pad.top+ch}" x2="${x}" y2="${pad.top+ch+4}" stroke="#889"/>`;
        }
        // NDX price horizontal line
        const ndxPrice=_ocCache.underlyingPrice;
        if(ndxPrice&&ndxPrice>=yMin&&ndxPrice<=yMax){
            const ny=pad.top+ch-((ndxPrice-yMin)/yRange)*ch;
            svg+=`<line x1="${pad.left}" y1="${ny}" x2="${pad.left+cw}" y2="${ny}" stroke="#ffc107" stroke-width="2" stroke-dasharray="6,3"/>`;
            svg+=`<text x="${pad.left+cw+4}" y="${ny+4}" font-size="9" font-weight="bold" fill="#ffc107">NDX $${Math.round(ndxPrice)}</text>`;
        }
        // Circles
        pts.forEach(p=>{
            const daysOut=Math.ceil((p.expDate-today)/864e5);
            const x=pad.left+(daysOut/totalDays)*cw;
            const y=pad.top+ch-((p.strike-yMin)/yRange)*ch;
            const r=maxV>0?12+((p.value/maxV)*30):15;
            const col=p.type==='CALL'?'#28a745':'#dc3545';const fill=p.type==='CALL'?'rgba(40,167,69,0.3)':'rgba(220,53,69,0.3)';
            svg+=`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${col}" stroke-width="2"/>`;
            svg+=`<text x="${x}" y="${y+4}" text-anchor="middle" font-size="9" font-weight="bold" fill="${col}">${p.sid}</text>`;
        });
        // Title + legend
        svg+=`<text x="${width/2}" y="20" text-anchor="middle" font-size="13" font-weight="bold" fill="#ccd">Spreads Visualization (${fmtVal(callVal+putVal)})</text>`;
        svg+=`<circle cx="${pad.left+10}" cy="${pad.top+12}" r="6" fill="rgba(40,167,69,0.3)" stroke="#28a745" stroke-width="2"/>`;
        svg+=`<text x="${pad.left+22}" y="${pad.top+16}" font-size="9" fill="#ccd">Call</text>`;
        svg+=`<circle cx="${pad.left+60}" cy="${pad.top+12}" r="6" fill="rgba(220,53,69,0.3)" stroke="#dc3545" stroke-width="2"/>`;
        svg+=`<text x="${pad.left+72}" y="${pad.top+16}" font-size="9" fill="#ccd">Put</text>`;
        svg+=`<text x="${width-20}" y="${pad.top+16}" text-anchor="end" font-size="11" font-weight="bold" fill="#28a745">Calls: ${fmtVal(callVal)}</text>`;
        svg+=`<text x="${width-20}" y="${pad.top+ch-4}" text-anchor="end" font-size="11" font-weight="bold" fill="#dc3545">Puts: ${fmtVal(putVal)}</text>`;
        svg+=`<text x="${pad.left+cw/2}" y="${height-8}" text-anchor="middle" font-size="10" fill="#889">Short Leg Expiry</text>`;
        svg+=`<text x="12" y="${pad.top+ch/2}" text-anchor="middle" font-size="10" fill="#889" transform="rotate(-90,12,${pad.top+ch/2})">Strike ($)</text>`;
        svg+='</svg>';
        return svg;
    }

    return h('div',{style:{overflowX:'auto',overflowY:'auto',maxHeight:'calc(100vh - 280px)'}},
        h('div',{style:{color:'#889',fontSize:11,marginBottom:6,display:'flex',justifyContent:'space-between'}},
            h('span',null,`${filtered.length} spreads${isFiltered?' (filtered)':''} | Total Market: ${fmtVal(totalValue)} | Total Cost: ${fmtVal(totalCostSum)}`),
            h('button',{style:{...btnS,fontSize:10,padding:'3px 10px'},onClick:()=>setShowChart(p=>!p)},showChart?'Hide Chart':'Show Chart'),
        ),
        h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:11}},
            h('thead',null,h('tr',null,
                h('th',{style:thS},''),h('th',{style:thS},'ID'),
                h('th',{style:{...thS,cursor:'pointer',color:isFiltered?'#ffc107':'inherit',textDecoration:isFiltered?'underline':'none'},onClick:openFilter},tradeLabel),
                h('th',{style:thR},'Margin'),h('th',{style:thR},'Margin/Sp'),h('th',{style:thR},'Qty'),
                h('th',{style:thR},'Cost Basis'+padR),
                h('th',{style:thR},'Market'+padR),
                h('th',{style:thR},'Gain'+padR),
                h('th',{style:thR},'Age'),h('th',{style:thR},'Expiry'),
            )),
            h('tbody',null,
                filtered.map((sp,i)=>{
                    const bg=sp.hasNoLong?'#3a1111':i%2===0?'#111128':'#0d0d20';
                    const exp=expanded[sp.sid];
                    return h(Fragment,{key:sp.sid},
                        h('tr',{style:{background:bg,cursor:'pointer'},onClick:()=>setExpanded(p=>({...p,[sp.sid]:!p[sp.sid]}))},
                            h('td',{style:{...tdS,width:30,textAlign:'center',color:C.accent,fontSize:10}},exp?'▼':'▶'),
                            h('td',{style:{...tdS,fontWeight:700,color:C.accent}},sp.sid),
                            h('td',{style:{...tdS,fontWeight:600,fontSize:11}},sp.tradeStr),
                            h('td',{style:tdR},sp.totalMargin!=null?fmtVal(sp.totalMargin):'---'),
                            h('td',{style:tdR},sp.marginPerSpread!=null?'$'+Math.abs(sp.marginPerSpread).toFixed(0):'---'),
                            h('td',{style:tdR},sp.qty),
                            h('td',{style:{...tdR,whiteSpace:'nowrap'}},fmtVal(sp.totalCost),h('span',{style:{color:'#667',fontSize:10,display:'inline-block',minWidth:perValWidth+'ch',textAlign:'right'}},fmtPr(sp.costBasis))),
                            h('td',{style:{...tdR,whiteSpace:'nowrap',color:sp.spreadValue>=0?C.green:C.red}},fmtVal(sp.spreadValue),h('span',{style:{color:'#667',fontSize:10,display:'inline-block',minWidth:perValWidth+'ch',textAlign:'right'}},fmtPr(sp.marketPrice))),
                            h('td',{style:{...tdR,whiteSpace:'nowrap',color:colorVal(sp.gainValue)}},fmtVal(sp.gainValue),h('span',{style:{color:colorVal(sp.gainPct),fontSize:10,display:'inline-block',minWidth:perValWidth+'ch',textAlign:'right'}},sp.gainPct.toFixed(2)+'%')),
                            h('td',{style:tdR},sp.ageStr),
                            h('td',{style:tdR},sp.dteStr),
                        ),
                        // ── Expanded: Short leg row ──
                        exp&&h('tr',{style:{background:'#0a0a20',opacity:0.85}},
                            h('td',{style:{...tdS,paddingLeft:20,color:C.red,fontSize:10,fontWeight:600}},'S'),
                            h('td',{style:tdS},''),
                            h('td',{style:{...tdS,fontSize:10,color:C.red,maxWidth:260,overflow:'hidden',textOverflow:'ellipsis'}},sp.shortLeg.symbol),
                            h('td',{style:tdR},''),h('td',{style:tdR},''),
                            h('td',{style:{...tdR,fontSize:10,color:C.red}},sp.shortLeg.qty),
                            h('td',{style:{...tdR,fontSize:10,whiteSpace:'nowrap'}},fmtVal(sp.shortLeg.legCost),h('span',{style:{color:'#667',display:'inline-block',minWidth:perValWidth+'ch',textAlign:'right'}},fmtPr(sp.shortLeg.cost))),
                            h('td',{style:{...tdR,fontSize:10,whiteSpace:'nowrap',color:sp.shortLeg.legMV>=0?C.green:C.red}},fmtVal(sp.shortLeg.legMV),h('span',{style:{color:'#667',display:'inline-block',minWidth:perValWidth+'ch',textAlign:'right'}},fmtPr(sp.shortLeg.mkt))),
                            h('td',{style:tdR},''),
                            h('td',{style:tdR},''),h('td',{style:{...tdR,fontSize:10}},sp.shortLeg.expiry),
                        ),
                        // ── Expanded: Long leg row ──
                        exp&&sp.longLeg&&h('tr',{style:{background:'#0a0a20',opacity:0.85}},
                            h('td',{style:{...tdS,paddingLeft:20,color:C.green,fontSize:10,fontWeight:600}},'L'),
                            h('td',{style:tdS},''),
                            h('td',{style:{...tdS,fontSize:10,color:C.green,maxWidth:260,overflow:'hidden',textOverflow:'ellipsis'}},sp.longLeg.symbol),
                            h('td',{style:tdR},''),h('td',{style:tdR},''),
                            h('td',{style:{...tdR,fontSize:10,color:C.green}},sp.longLeg.qty),
                            h('td',{style:{...tdR,fontSize:10,whiteSpace:'nowrap'}},fmtVal(sp.longLeg.legCost),h('span',{style:{color:'#667',display:'inline-block',minWidth:perValWidth+'ch',textAlign:'right'}},fmtPr(sp.longLeg.cost))),
                            h('td',{style:{...tdR,fontSize:10,whiteSpace:'nowrap',color:sp.longLeg.legMV>=0?C.green:C.red}},fmtVal(sp.longLeg.legMV),h('span',{style:{color:'#667',display:'inline-block',minWidth:perValWidth+'ch',textAlign:'right'}},fmtPr(sp.longLeg.mkt))),
                            h('td',{style:tdR},''),
                            h('td',{style:tdR},''),h('td',{style:{...tdR,fontSize:10}},sp.longLeg.expiry),
                        ),
                        // ── No long leg warning ──
                        exp&&!sp.longLeg&&h('tr',{style:{background:'#0a0a20'}},
                            h('td',{style:{...tdS,paddingLeft:20,color:C.red,fontSize:10,fontWeight:600}},'L'),
                            h('td',{colSpan:10,style:{...tdS,color:C.red,fontSize:10}},'⚠ No matching long leg'),
                        ),
                    );
                }),
                // ── TOTALS ROW ──
                h('tr',{style:{background:'#1a1a3e',fontWeight:700,borderTop:'2px solid #4a4a7e'}},
                    h('td',{style:tdS},''),h('td',{style:tdS},''),
                    h('td',{style:{...tdS,color:C.accent}},'TOTALS'),
                    h('td',{style:tdR},totalMarginSum?fmtVal(totalMarginSum):'---'),
                    h('td',{style:tdR},''),h('td',{style:tdR},''),
                    h('td',{style:{...tdR,whiteSpace:'nowrap',color:totalCostSum>=0?C.green:C.red}},fmtVal(totalCostSum),totPadR),
                    h('td',{style:{...tdR,whiteSpace:'nowrap',color:totalValue>=0?C.green:C.red,fontSize:12}},fmtVal(totalValue),totPadR),
                    h('td',{style:{...tdR,whiteSpace:'nowrap',color:colorVal(totalGainSum)}},fmtVal(totalGainSum),totPadR),
                    h('td',{style:tdR},''),h('td',{style:tdR},''),
                ),
            ),
        ),
        // ── VISUALIZATION CHART ──
        showChart&&h('div',{ref:chartRef,style:{marginTop:16,background:'#0a0a1a',borderRadius:8,padding:8,border:'1px solid #1e1e3e'}},
            h('div',{dangerouslySetInnerHTML:{__html:renderChart()||'<div style="color:#556;text-align:center;padding:40px;">No chart data</div>'}}),
        ),
        // ── FILTER MODAL ──
        showFilter&&h(DraggableFilterModal,{filterDraft,setFilterDraft,applyFilter,clearFilter,onClose:()=>setShowFilter(false)}),
    );
}

// Draggable filter modal component
function DraggableFilterModal({filterDraft,setFilterDraft,applyFilter,clearFilter,onClose}){
    const [pos,setPos]=useState({x:null,y:null});
    const [dragging,setDragging]=useState(false);
    const dragStart=useRef({mx:0,my:0,ox:0,oy:0});

    useEffect(()=>{if(pos.x===null)setPos({x:Math.max(0,(window.innerWidth-380)/2),y:Math.max(0,(window.innerHeight-400)/2)});},[]);

    useEffect(()=>{
        if(!dragging)return;
        const onMove=e=>setPos({x:dragStart.current.ox+(e.clientX-dragStart.current.mx),y:dragStart.current.oy+(e.clientY-dragStart.current.my)});
        const onUp=()=>setDragging(false);
        window.addEventListener('mousemove',onMove);window.addEventListener('mouseup',onUp);
        return()=>{window.removeEventListener('mousemove',onMove);window.removeEventListener('mouseup',onUp);};
    },[dragging]);

    function startDrag(e){dragStart.current={mx:e.clientX,my:e.clientY,ox:pos.x,oy:pos.y};setDragging(true);e.preventDefault();}

    return h('div',{style:{position:'fixed',inset:0,background:'rgba(0,0,0,0.6)',zIndex:2000},onClick:e=>{if(e.target===e.currentTarget)onClose();}},
        h('div',{style:{position:'absolute',left:pos.x,top:pos.y,background:'#1a1a3e',border:'1px solid #2a2a5e',borderRadius:10,width:380,boxShadow:'0 8px 32px rgba(0,0,0,0.6)',overflow:'hidden'}},
            // Draggable header
            h('div',{onMouseDown:startDrag,style:{padding:'12px 16px',borderBottom:'1px solid #2a2a5e',display:'flex',justifyContent:'space-between',alignItems:'center',cursor:'move',userSelect:'none'}},
                h('span',{style:{color:C.accent,fontWeight:700,fontSize:14}},'Filter Spreads'),
                h('span',{style:{cursor:'pointer',color:'#889',fontSize:16},onClick:onClose},'✕'),
            ),
            h('div',{style:{padding:'12px 16px'}},
                // Option type
                h('div',{style:{marginBottom:12}},
                    h('div',{style:{color:'#aab',fontSize:11,marginBottom:6}},'Option Type'),
                    h('label',{style:{color:'#ccd',fontSize:12,marginRight:16,cursor:'pointer'}},
                        h('input',{type:'checkbox',checked:filterDraft.showCalls,onChange:e=>setFilterDraft(p=>({...p,showCalls:e.target.checked})),style:{marginRight:4}}),'Calls'),
                    h('label',{style:{color:'#ccd',fontSize:12,cursor:'pointer'}},
                        h('input',{type:'checkbox',checked:filterDraft.showPuts,onChange:e=>setFilterDraft(p=>({...p,showPuts:e.target.checked})),style:{marginRight:4}}),'Puts'),
                ),
                // Age filters
                h('div',{style:{marginBottom:12}},
                    h('div',{style:{color:'#aab',fontSize:11,marginBottom:6}},'Age (days since opened)'),
                    h('div',{style:{display:'flex',gap:8,alignItems:'center'}},
                        h('span',{style:{color:'#889',fontSize:11,width:70}},'Older than'),
                        h('input',{type:'number',style:{...inpS,width:70,textAlign:'right'},placeholder:'—',value:filterDraft.ageMin,
                            onChange:e=>setFilterDraft(p=>({...p,ageMin:e.target.value}))}),
                        h('span',{style:{color:'#889',fontSize:11}},'days'),
                    ),
                    h('div',{style:{display:'flex',gap:8,alignItems:'center',marginTop:6}},
                        h('span',{style:{color:'#889',fontSize:11,width:70}},'Younger than'),
                        h('input',{type:'number',style:{...inpS,width:70,textAlign:'right'},placeholder:'—',value:filterDraft.ageMax,
                            onChange:e=>setFilterDraft(p=>({...p,ageMax:e.target.value}))}),
                        h('span',{style:{color:'#889',fontSize:11}},'days'),
                    ),
                ),
                // Expiry filters
                h('div',{style:{marginBottom:16}},
                    h('div',{style:{color:'#aab',fontSize:11,marginBottom:6}},'Long Leg Expiry'),
                    h('div',{style:{display:'flex',gap:8,alignItems:'center'}},
                        h('span',{style:{color:'#889',fontSize:11,width:70}},'Expires in <'),
                        h('input',{type:'number',style:{...inpS,width:70,textAlign:'right'},placeholder:'—',value:filterDraft.expiryMax,
                            onChange:e=>setFilterDraft(p=>({...p,expiryMax:e.target.value}))}),
                        h('span',{style:{color:'#889',fontSize:11}},'days'),
                    ),
                    h('div',{style:{display:'flex',gap:8,alignItems:'center',marginTop:6}},
                        h('span',{style:{color:'#889',fontSize:11,width:70}},'Expires in >'),
                        h('input',{type:'number',style:{...inpS,width:70,textAlign:'right'},placeholder:'—',value:filterDraft.expiryMin,
                            onChange:e=>setFilterDraft(p=>({...p,expiryMin:e.target.value}))}),
                        h('span',{style:{color:'#889',fontSize:11}},'days'),
                    ),
                ),
                // Buttons
                h('div',{style:{display:'flex',justifyContent:'flex-end',gap:8}},
                    h('button',{style:{...btnS,background:'#444'},onClick:clearFilter},'Clear'),
                    h('button',{style:{...btnS,background:'#666'},onClick:onClose},'Cancel'),
                    h('button',{style:{...btnS,background:C.green},onClick:applyFilter},'Apply'),
                ),
            ),
        ),
    );
}

// SpreadDetailPanel no longer needed (integrated above)

// ═══════════════════════════════════════════════
// LOTS VIEW
// ═══════════════════════════════════════════════
function LotsView({data,positions,orders,marginData,setMarginData}){
    const [expanded,setExpanded]=useState({});
    const [allExpanded,setAllExpanded]=useState(false);
    const [sortField,setSortField]=useState('symbol');
    const [sortDir,setSortDir]=useState('asc');
    const [showMarginModal,setShowMarginModal]=useState(false);
    const [marginDraft,setMarginDraft]=useState({}); // temp state for modal inputs

    // Helper: get symbol from lot's parent position
    function getSymbol(lot){
        const pos=lot._position||{};
        return pos.symbolDescription||pos.Product?.symbol||lot.symbolDescription||'N/A';
    }
    // Helper: is this a short position
    function isShortPos(lot){
        const pos=lot._position||{};
        return pos.quantity!=null&&pos.quantity<0;
    }
    // Helper: current market price per contract from position
    function getMarketPrice(lot){
        const pos=lot._position||{};
        if(pos.quantity&&pos.marketValue){
            return Math.abs(pos.marketValue)/Math.abs(pos.quantity)/100;
        }
        return 0;
    }
    // Helper: parse expiry from symbol description like "NDXP Feb 28 '26 $22000 Call"
    function parseDTE(symbol){
        const months={Jan:0,Feb:1,Mar:2,Apr:3,May:4,Jun:5,Jul:6,Aug:7,Sep:8,Oct:9,Nov:10,Dec:11};
        const m=symbol.match(/(\w{3})\s+(\d{1,2})\s+'(\d{2})/);
        if(!m||months[m[1]]==null)return null;
        const expDate=new Date(2000+parseInt(m[3]),months[m[1]],parseInt(m[2]));
        return Math.ceil((expDate-Date.now())/(864e5));
    }
    // Helper: parse expiry as timestamp for sorting
    function parseExpiryTime(symbol){
        const months={Jan:0,Feb:1,Mar:2,Apr:3,May:4,Jun:5,Jul:6,Aug:7,Sep:8,Oct:9,Nov:10,Dec:11};
        const m=symbol.match(/(\w{3})\s+(\d{1,2})\s+'(\d{2})/);
        if(!m||months[m[1]]==null)return 0;
        return new Date(2000+parseInt(m[3]),months[m[1]],parseInt(m[2])).getTime();
    }

    // ── SPREAD ID ASSIGNMENT (matches reference app logic) ──
    // 1. Group lots by symbol
    // 2. Classify each symbol group as short or long
    // 3. For each short, look at its order IDs to find multi-leg spread orders
    // 4. Match the BUY leg of that order to a long symbol group
    // 5. Assign sequential S1, S2, S3... IDs; orphan longs get S99
    const spreadAssignments=useMemo(()=>{
        const assignments=new Map(); // symbol -> spreadId
        if(!data||data.length===0)return assignments;
        const orderList=orders||[];

        // Group lots by symbol
        const lotsBySymbol=new Map();
        data.forEach(lot=>{
            const sym=getSymbol(lot);
            if(!lotsBySymbol.has(sym))lotsBySymbol.set(sym,[]);
            lotsBySymbol.get(sym).push(lot);
        });

        // Classify into short and long groups
        const shortGroups=[];
        const longGroups=[];
        lotsBySymbol.forEach((lots,sym)=>{
            const short=isShortPos(lots[0]);
            const orderNos=[...new Set(lots.map(l=>l.orderNo).filter(Boolean))];
            const entry={symbol:sym,lots,short,orderNos,expiryTime:parseExpiryTime(sym)};
            if(short)shortGroups.push(entry); else longGroups.push(entry);
        });

        // Sort shorts by expiry (nearest first)
        shortGroups.sort((a,b)=>a.expiryTime-b.expiryTime);

        let spreadCounter=1;
        const usedLongs=new Set();

        shortGroups.forEach(shortData=>{
            const spreadId=`S${spreadCounter}`;
            assignments.set(shortData.symbol,spreadId);
            let foundMatch=false;

            // Look through orders for this short to find multi-leg (spread) orders
            for(const orderNo of shortData.orderNos){
                if(foundMatch)break;
                const order=orderList.find(o=>o.orderId===orderNo||o.orderId===Number(orderNo));
                if(!order)continue;
                const detail=order.OrderDetail?.[0];
                const instruments=detail?.Instrument||[];

                if(instruments.length>=2){
                    // Multi-leg order - find the BUY leg
                    for(const inst of instruments){
                        if(inst.orderAction==='BUY_OPEN'||inst.orderAction==='BUY'){
                            const longSymDesc=inst.symbolDescription;
                            // Match to a long symbol group
                            const matchingLong=longGroups.find(l=>l.symbol===longSymDesc&&!usedLongs.has(l.symbol));
                            if(matchingLong){
                                assignments.set(matchingLong.symbol,spreadId);
                                usedLongs.add(matchingLong.symbol);
                                foundMatch=true;
                                break;
                            }
                        }
                    }
                }
            }
            spreadCounter++;
        });

        // Orphan longs get S99
        longGroups.forEach(lg=>{
            if(!usedLongs.has(lg.symbol)){
                assignments.set(lg.symbol,'S99');
            }
        });

        return assignments;
    },[data,orders]);

    // Enhance each lot with computed fields
    const enhanced=useMemo(()=>{
        if(!data||data.length===0)return[];
        const orderList=orders||[];
        return data.map(lot=>{
        const symbol=getSymbol(lot);
        const short=isShortPos(lot);
        const rawQty=lot.remainingQty||lot.originalQty||lot.quantity||0;
        const qty=short?-Math.abs(rawQty):rawQty;
        const costRaw=lot.price||lot.pricePaid||0;
        const cost=short?-Math.abs(costRaw):costRaw;
        const mktRaw=getMarketPrice(lot);
        const mkt=short?-Math.abs(mktRaw):mktRaw;
        // Get acquiredDate from matching order (executedTime > placedTime > lot.acquiredDate)
        let acquiredDate=lot.acquiredDate;
        const oNo=lot.orderNo||lot.orderId;
        if(oNo){
            const mo=orderList.find(o=>o.orderId===oNo||o.orderId===Number(oNo));
            if(mo){const det=mo.OrderDetail?.[0];if(det){acquiredDate=det.executedTime||det.placedTime||acquiredDate;}}
        }
        let gainPct=0;
        if(costRaw>0)gainPct=short?((costRaw-mktRaw)/costRaw)*100:((mktRaw-costRaw)/costRaw)*100;
        let age=null;
        if(acquiredDate){const d=new Date(acquiredDate);if(!isNaN(d))age=Math.floor((Date.now()-d)/864e5);}
        const dte=parseDTE(symbol);
        // Use order-matched spread ID from assignment map
        const spreadId=spreadAssignments.get(symbol)||'—';
        const orderNo=lot.orderNo||lot.orderId||'—';
        return{symbol,spreadId,acquiredDate,qty,cost,costRaw,mkt,mktRaw,gainPct,age,dte,orderNo,short,_raw:lot};
    });
    },[data,spreadAssignments,orders]);

    // Group lots by symbol (position)
    const groups=useMemo(()=>{
        if(enhanced.length===0)return[];
        const map=new Map();
        enhanced.forEach(lot=>{
            if(!map.has(lot.symbol))map.set(lot.symbol,[]);
            map.get(lot.symbol).push(lot);
        });
        // Sort groups
        const entries=[...map.entries()];
        entries.sort((a,b)=>{
            const ga=a[1],gb=b[1];
            if(sortField==='symbol')return sortDir==='asc'?a[0].localeCompare(b[0]):b[0].localeCompare(a[0]);
            // Sort by first lot's value for numeric fields
            const va=ga[0]?.[sortField]??0,vb=gb[0]?.[sortField]??0;
            if(typeof va==='number'&&typeof vb==='number')return sortDir==='asc'?va-vb:vb-va;
            return 0;
        });
        return entries;
    },[enhanced,sortField,sortDir]);

    // Spread ID color map
    const spreadColors=useMemo(()=>{
        const colors=['#1a2a3e','#1a3a2e','#3a2a1a','#2e1a3a','#1a3a3a','#3a3a1a','#2a1a2e','#1e2e1a'];
        const map={};let idx=0;
        groups.forEach(([,lots])=>{
            const ids=[...new Set(lots.map(l=>l.spreadId).filter(s=>s&&s!=='—'))];
            if(ids.length===1){if(!map[ids[0]]){map[ids[0]]=colors[idx%colors.length];idx++;}}
        });
        return map;
    },[groups]);

    function toggleSort(f){if(sortField===f)setSortDir(d=>d==='asc'?'desc':'asc');else{setSortField(f);setSortDir('asc');}}
    function toggleGroup(sym){setExpanded(p=>({...p,[sym]:!p[sym]}));}
    function toggleAll(){
        const next=!allExpanded;
        setAllExpanded(next);
        const newExp={};
        groups.forEach(([sym])=>{newExp[sym]=next;});
        setExpanded(newExp);
    }
    function isExp(sym){return expanded[sym]||false;}

    function fmtDateShort(ts){if(!ts)return'—';const d=new Date(ts);return isNaN(d)?'—':d.toLocaleDateString();}
    function fmtDateTime(ts){if(!ts)return'—';const d=new Date(ts);return isNaN(d)?'—':d.toLocaleDateString()+' '+d.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});}
    function fmtSignedPrice(v){if(v==null||isNaN(v))return'—';const sign=v<0?'-':'';return sign+'$'+Math.abs(v).toFixed(2);}
    function fmtMargin(v){if(v==null)return'---';return(v<0?'-$':'$')+Math.abs(v).toLocaleString();}
    function fmtMarginPC(v){if(v==null)return'---';return(v<0?'-$':'$')+Math.abs(v).toFixed(0);}

    // Get margin for a symbol group, compute per-contract
    function getGroupMargin(symbol,totalQty){
        const m=marginData[symbol];
        if(m==null)return{margin:null,perContract:null};
        const absQty=Math.abs(totalQty);
        return{margin:m,perContract:absQty>0?m/absQty:null};
    }

    // Open margin modal — populate draft from current marginData
    function openMarginModal(){
        const draft={};
        groups.forEach(([symbol])=>{if(marginData[symbol]!=null)draft[symbol]=marginData[symbol];});
        setMarginDraft(draft);
        setShowMarginModal(true);
    }
    // Save margins from modal
    function saveMargins(){
        setMarginData({...marginDraft});
        setShowMarginModal(false);
    }
    // Handle paste in margin modal (bulk paste from Excel)
    function handleMarginPaste(e,startIdx,symbolList){
        e.preventDefault();
        const paste=e.clipboardData.getData('text');
        const values=paste.split(/[\r\n\t]+/).filter(v=>v.trim()!=='');
        const newDraft={...marginDraft};
        values.forEach((val,i)=>{
            const idx=startIdx+i;
            if(idx<symbolList.length){
                const num=parseInt(val.trim().replace(/[,$]/g,''));
                if(!isNaN(num))newDraft[symbolList[idx]]=num;
            }
        });
        setMarginDraft(newDraft);
    }

    // Build symbol list for margin modal (sorted by expiry then strike)
    const marginSymbolList=useMemo(()=>{
        return groups.map(([symbol,lots])=>{
            const pos=lots[0]?._raw?._position||{};
            const totalQty=lots.reduce((s,l)=>s+l.qty,0);
            const mv=pos.marketValue||0;
            return{symbol,qty:totalQty,mv,expiryTime:parseExpiryTime(symbol)};
        }).sort((a,b)=>a.expiryTime-b.expiryTime);
    },[groups]);

    // ── EARLY RETURN (must be after ALL hooks) ──
    if(!data||data.length===0)return h('div',{style:{color:'#556',padding:40,textAlign:'center'}},'No lot data available.');

    const cols=[
        {key:'_expand',label:allExpanded?'▼':'▶',num:false,w:30,clickAll:true},
        {key:'symbol',label:'Symbol',num:false},
        {key:'margin',label:'Margin',num:true,clickMargin:true},
        {key:'marginPC',label:'Margin/Ct',num:true},
        {key:'spreadId',label:'Spread ID',num:false},
        {key:'acquiredDate',label:'Acquired',num:false},
        {key:'qty',label:'Qty',num:true},
        {key:'cost',label:'Cost Basis',num:true},
        {key:'mkt',label:'Market',num:true},
        {key:'gainPct',label:'Gain %',num:true},
        {key:'age',label:'Age',num:true},
        {key:'dte',label:'Expiry',num:true},
        {key:'orderNo',label:'Order ID',num:false},
    ];

    return h('div',{style:{overflowX:'auto',overflowY:'auto',maxHeight:'calc(100vh - 280px)'}},
        h('div',{style:{color:'#889',fontSize:11,marginBottom:6}},`${data.length} lots in ${groups.length} positions`),
        h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:11}},
            h('thead',null,h('tr',null,cols.map(c=>
                h('th',{key:c.key,style:{...(c.num?thR:thS),cursor:'pointer',width:c.w||'auto',minWidth:c.w||'auto',userSelect:'none',
                    ...(c.clickMargin?{color:'#ffc107',textDecoration:'underline'}:{})},
                    onClick:()=>c.clickAll?toggleAll():c.clickMargin?openMarginModal():toggleSort(c.key)},
                    c.label+(sortField===c.key&&!c.clickAll&&!c.clickMargin?(sortDir==='asc'?' ▲':' ▼'):''),
                ),
            ))),
            h('tbody',null,groups.map(([symbol,lots])=>{
                const isGroup=lots.length>1;
                const exp=isExp(symbol);
                const sids=[...new Set(lots.map(l=>l.spreadId).filter(s=>s&&s!=='—'))];
                const groupSpreadId=sids.length===1?sids[0]:null;
                const bgBase=groupSpreadId&&spreadColors[groupSpreadId]?spreadColors[groupSpreadId]:'';

                // Compute group summary
                const totalRawQty=lots.reduce((s,l)=>s+Math.abs(l.qty),0);
                const firstLot=lots[0];
                const short=firstLot.short;
                const totalQty=short?-totalRawQty:totalRawQty;
                const totalCost=lots.reduce((s,l)=>s+Math.abs(l.costRaw)*Math.abs(l.qty),0);
                const avgCostRaw=totalRawQty>0?totalCost/totalRawQty:0;
                const avgCost=short?-avgCostRaw:avgCostRaw;
                const mktRaw=firstLot.mktRaw;
                const mkt=short?-mktRaw:mktRaw;
                let gainPct=0;
                if(avgCostRaw>0)gainPct=short?((avgCostRaw-mktRaw)/avgCostRaw)*100:((mktRaw-avgCostRaw)/avgCostRaw)*100;
                const oldestAcq=lots.reduce((o,l)=>{if(!l.acquiredDate)return o;return(!o||l.acquiredDate<o)?l.acquiredDate:o;},null);
                let age=null;
                if(oldestAcq){const d=new Date(oldestAcq);if(!isNaN(d))age=Math.floor((Date.now()-d)/864e5);}
                const dte=parseDTE(symbol);
                const orderNos=[...new Set(lots.map(l=>l.orderNo).filter(o=>o&&o!=='—'))];
                const orderNo=orderNos.length===1?orderNos[0]:'';
                const spreadId=groupSpreadId||lots[0].spreadId||'—';
                const{margin,perContract}=getGroupMargin(symbol,totalQty);

                const groupRow=h('tr',{key:symbol,style:{background:bgBase||'#111128',cursor:isGroup?'pointer':'default',fontWeight:600},onClick:()=>isGroup&&toggleGroup(symbol)},
                    h('td',{style:{...tdS,textAlign:'center',width:30,color:C.accent,fontSize:10}},isGroup?(exp?'▼':'▶'):''),
                    h('td',{style:{...tdS,maxWidth:260,overflow:'hidden',textOverflow:'ellipsis'}},symbol),
                    h('td',{style:tdR},fmtMargin(margin)),
                    h('td',{style:tdR},fmtMarginPC(perContract)),
                    h('td',{style:{...tdS,color:C.accent}},spreadId),
                    h('td',{style:tdS},fmtDateShort(oldestAcq)),
                    h('td',{style:{...tdR,color:totalQty<0?C.red:C.green}},totalQty),
                    h('td',{style:{...tdR,color:avgCost<0?C.red:'inherit'}},fmtSignedPrice(avgCost)),
                    h('td',{style:{...tdR,color:mkt<0?C.red:'inherit'}},fmtSignedPrice(mkt)),
                    h('td',{style:{...tdR,color:colorVal(gainPct)}},gainPct.toFixed(2)+'%'),
                    h('td',{style:{...tdR,color:'#aab'}},age!=null?age+'d':'—'),
                    h('td',{style:{...tdR,color:typeof dte==='number'&&dte<=7?C.red:'#aab'}},dte!=null?dte+'d':'—'),
                    h('td',{style:{...tdS,color:'#667'}},orderNo),
                );

                // Detail rows (individual lots within the group)
                const detailRows=isGroup&&exp?lots.map((lot,li)=>
                    h('tr',{key:symbol+'-'+li,style:{background:bgBase?bgBase+'cc':'#0d0d20',opacity:0.85}},
                        h('td',{style:tdS},''),
                        h('td',{style:{...tdS,paddingLeft:24,fontSize:10,color:'#889',maxWidth:260,overflow:'hidden',textOverflow:'ellipsis'}},lot.symbol),
                        h('td',{style:{...tdR,fontSize:10}},''),
                        h('td',{style:{...tdR,fontSize:10}},''),
                        h('td',{style:{...tdS,color:C.accent,fontSize:10}},lot.spreadId),
                        h('td',{style:{...tdS,fontSize:10}},fmtDateTime(lot.acquiredDate)),
                        h('td',{style:{...tdR,color:lot.qty<0?C.red:C.green,fontSize:10}},lot.qty),
                        h('td',{style:{...tdR,fontSize:10,color:lot.cost<0?C.red:'inherit'}},fmtSignedPrice(lot.cost)),
                        h('td',{style:{...tdR,fontSize:10,color:lot.mkt<0?C.red:'inherit'}},fmtSignedPrice(lot.mkt)),
                        h('td',{style:{...tdR,fontSize:10,color:colorVal(lot.gainPct)}},lot.gainPct.toFixed(2)+'%'),
                        h('td',{style:{...tdR,fontSize:10,color:'#aab'}},lot.age!=null?lot.age+'d':'—'),
                        h('td',{style:{...tdR,fontSize:10,color:typeof lot.dte==='number'&&lot.dte<=7?C.red:'#aab'}},lot.dte!=null?lot.dte+'d':'—'),
                        h('td',{style:{...tdS,fontSize:10,color:'#667'}},lot.orderNo),
                    ),
                ):[];

                return h(Fragment,{key:symbol},groupRow,...detailRows);
            })),
        ),
        // ── MARGIN INPUT MODAL (draggable + resizable) ──
        showMarginModal&&h(MarginModal,{marginSymbolList,marginDraft,setMarginDraft,handleMarginPaste,
            onSave:saveMargins,onCancel:()=>setShowMarginModal(false),onClear:()=>setMarginDraft({})}),
    );
}

// Separate component for draggable/resizable margin modal
function MarginModal({marginSymbolList,marginDraft,setMarginDraft,handleMarginPaste,onSave,onCancel,onClear}){
    const modalRef=useRef(null);
    const [pos,setPos]=useState({x:null,y:null});
    const [size,setSize]=useState({w:650,h:500});
    const [dragging,setDragging]=useState(false);
    const [resizing,setResizing]=useState(false);
    const dragStart=useRef({mx:0,my:0,ox:0,oy:0});
    const resizeStart=useRef({mx:0,my:0,ow:0,oh:0});

    // Center on first render
    useEffect(()=>{
        if(pos.x===null){
            setPos({x:Math.max(0,(window.innerWidth-size.w)/2),y:Math.max(0,(window.innerHeight-size.h)/2)});
        }
    },[]);

    // Drag handlers
    useEffect(()=>{
        if(!dragging)return;
        const onMove=e=>{setPos({x:dragStart.current.ox+(e.clientX-dragStart.current.mx),y:dragStart.current.oy+(e.clientY-dragStart.current.my)});};
        const onUp=()=>setDragging(false);
        window.addEventListener('mousemove',onMove);window.addEventListener('mouseup',onUp);
        return()=>{window.removeEventListener('mousemove',onMove);window.removeEventListener('mouseup',onUp);};
    },[dragging]);

    // Resize handlers
    useEffect(()=>{
        if(!resizing)return;
        const onMove=e=>{
            setSize({w:Math.max(400,resizeStart.current.ow+(e.clientX-resizeStart.current.mx)),
                     h:Math.max(300,resizeStart.current.oh+(e.clientY-resizeStart.current.my))});
        };
        const onUp=()=>setResizing(false);
        window.addEventListener('mousemove',onMove);window.addEventListener('mouseup',onUp);
        return()=>{window.removeEventListener('mousemove',onMove);window.removeEventListener('mouseup',onUp);};
    },[resizing]);

    function startDrag(e){dragStart.current={mx:e.clientX,my:e.clientY,ox:pos.x,oy:pos.y};setDragging(true);e.preventDefault();}
    function startResize(e){resizeStart.current={mx:e.clientX,my:e.clientY,ow:size.w,oh:size.h};setResizing(true);e.preventDefault();e.stopPropagation();}
    function fmtMV(v){if(!v)return'$0';return(v<0?'-$':'$')+Math.abs(v).toLocaleString();}

    return h('div',{style:{position:'fixed',inset:0,background:'rgba(0,0,0,0.6)',zIndex:2000},onClick:e=>{if(e.target===e.currentTarget)onCancel();}},
        h('div',{ref:modalRef,style:{position:'absolute',left:pos.x,top:pos.y,width:size.w,height:size.h,
            background:'#1a1a3e',border:'1px solid #2a2a5e',borderRadius:10,display:'flex',flexDirection:'column',
            boxShadow:'0 8px 32px rgba(0,0,0,0.6)',overflow:'hidden'}},
            // Header (draggable)
            h('div',{onMouseDown:startDrag,style:{padding:'10px 16px',borderBottom:'1px solid #2a2a5e',display:'flex',justifyContent:'space-between',alignItems:'center',cursor:'move',userSelect:'none',flexShrink:0}},
                h('span',{style:{color:C.accent,fontWeight:700,fontSize:14}},'Update Margin Values'),
                h('div',{style:{display:'flex',gap:8,alignItems:'center'}},
                    h('span',{style:{color:'#667',fontSize:10}},'Paste from Excel to bulk-fill'),
                    h('span',{style:{cursor:'pointer',color:'#889',fontSize:16},onClick:onCancel},'✕'),
                ),
            ),
            // Table (scrollable)
            h('div',{style:{overflowY:'auto',flex:1,padding:'0 8px'}},
                h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:11}},
                    h('thead',null,h('tr',null,
                        h('th',{style:{...thS,position:'sticky',top:0}},'Symbol'),
                        h('th',{style:{...thR,position:'sticky',top:0}},'Qty'),
                        h('th',{style:{...thR,position:'sticky',top:0}},'Market Value'),
                        h('th',{style:{...thR,position:'sticky',top:0}},'Margin ($)'),
                    )),
                    h('tbody',null,marginSymbolList.map((item,idx)=>{
                        const mvColor=item.mv<0?C.red:C.green;
                        return h('tr',{key:item.symbol,style:{borderBottom:'1px solid #1e1e3e'}},
                            h('td',{style:{...tdS,fontWeight:700,maxWidth:260,overflow:'hidden',textOverflow:'ellipsis'}},item.symbol),
                            h('td',{style:{...tdR,color:item.qty<0?C.red:C.green}},item.qty),
                            h('td',{style:{...tdR,color:mvColor}},fmtMV(item.mv)),
                            h('td',{style:{...tdR,padding:'4px 8px'}},
                                h('input',{type:'number',
                                    style:{...inpS,width:100,textAlign:'right'},
                                    value:marginDraft[item.symbol]??'',
                                    placeholder:'---',
                                    onPaste:e=>handleMarginPaste(e,idx,marginSymbolList.map(x=>x.symbol)),
                                    onChange:e=>{
                                        const v=e.target.value;
                                        setMarginDraft(p=>{
                                            const n={...p};
                                            if(v===''||isNaN(parseInt(v)))delete n[item.symbol]; else n[item.symbol]=parseInt(v);
                                            return n;
                                        });
                                    },
                                }),
                            ),
                        );
                    })),
                ),
            ),
            // Footer
            h('div',{style:{padding:'10px 16px',borderTop:'1px solid #2a2a5e',display:'flex',justifyContent:'flex-end',gap:8,flexShrink:0}},
                h('button',{style:{...btnS,background:'#444'},onClick:onClear},'Clear All'),
                h('button',{style:{...btnS,background:'#666'},onClick:onCancel},'Cancel'),
                h('button',{style:{...btnS,background:C.green},onClick:onSave},'Update'),
            ),
            // Resize handle (bottom-right corner)
            h('div',{onMouseDown:startResize,style:{position:'absolute',bottom:0,right:0,width:16,height:16,cursor:'se-resize',
                background:'linear-gradient(135deg,transparent 50%,#4a4a7e 50%)',borderRadius:'0 0 10px 0'}}),
        ),
    );
}

// ═══════════════════════════════════════════════
// ORDERS VIEW
// ═══════════════════════════════════════════════
function OrdersView({data}){
    const [filter,setFilter]=useState('ALL');
    if(!data||data.length===0)return h('div',{style:{color:'#556',padding:40,textAlign:'center'}},'No orders found.');

    const filtered=useMemo(()=>{
        if(filter==='ALL')return data;
        return data.filter(o=>(o.OrderDetail?.[0]?.status||o.orderStatus||'')==filter);
    },[data,filter]);

    return h('div',null,
        h('div',{style:{display:'flex',gap:8,marginBottom:10,alignItems:'center'}},
            h('select',{style:inpS,value:filter,onChange:e=>setFilter(e.target.value)},
                h('option',{value:'ALL'},'All Orders'),
                h('option',{value:'EXECUTED'},'Executed'),h('option',{value:'OPEN'},'Open'),
                h('option',{value:'CANCELLED'},'Cancelled'),
            ),
            h('span',{style:{color:'#889',fontSize:11}},`${filtered.length} orders`),
        ),
        h('div',{style:{overflowX:'auto',overflowY:'auto',maxHeight:'calc(100vh - 300px)'}},
            h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:11}},
                h('thead',null,h('tr',null,
                    h('th',{style:thS},'Order ID'),h('th',{style:thS},'Date'),h('th',{style:thS},'Type'),
                    h('th',{style:thS},'Symbol'),h('th',{style:thS},'Action'),h('th',{style:thR},'Qty'),
                    h('th',{style:thR},'Price'),h('th',{style:thS},'Status'),h('th',{style:thR},'Filled Price'),
                )),
                h('tbody',null,filtered.map((o,i)=>{
                    const det=o.OrderDetail?.[0]||{};
                    const inst=det.Instrument?.[0]||{};
                    const prod=inst.Product||{};
                    const status=det.status||o.orderStatus||'—';
                    const fillPrice=inst.averageExecutionPrice||inst.filledQuantity?inst.averageExecutionPrice:'—';
                    const orderTs=det.executedTime||det.placedTime||o.orderPlacedTime||0;
                    const orderDate=orderTs?new Date(orderTs).toLocaleString([], {dateStyle:'short',timeStyle:'short'}):'—';
                    const symDesc=inst.symbolDescription||`${prod.symbol||''} ${prod.strikePrice||''} ${prod.callPut||''}`;
                    return h('tr',{key:i,style:{background:i%2===0?'#111128':'#0d0d20'}},
                        h('td',{style:{...tdS,color:C.accent}},o.orderId||'—'),
                        h('td',{style:tdS},orderDate),
                        h('td',{style:tdS},det.orderType||o.orderType||'—'),
                        h('td',{style:{...tdS,maxWidth:200,overflow:'hidden',textOverflow:'ellipsis'}},symDesc),
                        h('td',{style:tdS},inst.orderAction||'—'),
                        h('td',{style:tdR},inst.orderedQuantity||inst.quantity||'—'),
                        h('td',{style:tdR},det.limitPrice?fmt(det.limitPrice):'MKT'),
                        h('td',{style:{...tdS,color:status==='EXECUTED'?C.green:status==='OPEN'?'#ffc107':C.muted}},status),
                        h('td',{style:tdR},typeof fillPrice==='number'?fmt(fillPrice):'—'),
                    );
                })),
            ),
        ),
    );
}

// ═══════════════════════════════════════════════
// ORDER ENTRY VIEW
// ═══════════════════════════════════════════════
function OrderEntryView({acct}){
    const [sym,setSym]=useState('NDX');
    const [type,setType]=useState('call-calendar');
    const [qty,setQty]=useState(1);
    const [sExp,setSExp]=useState('');const [lExp,setLExp]=useState('');
    const [strike,setStrike]=useState('');const [price,setPrice]=useState('0.40');
    const [pType,setPType]=useState('NET_CREDIT');const [dur,setDur]=useState('GOOD_FOR_DAY');
    const [pvId,setPvId]=useState(null);const [result,setResult]=useState(null);
    const isCall=type.includes('call');
    async function preview(){
        const payload={orderType:'SPREADS',legs:[
            {symbol:sym,securityType:'OPTN',callPut:isCall?'CALL':'PUT',expiryDate:sExp,strikePrice:Number(strike),orderAction:'SELL_OPEN',quantity:qty},
            {symbol:sym,securityType:'OPTN',callPut:isCall?'CALL':'PUT',expiryDate:lExp,strikePrice:Number(strike),orderAction:'BUY_OPEN',quantity:qty},
        ],priceType:pType,limitPrice:Number(price),stopPrice:0,orderTerm:dur,allOrNone:false};
        const r=await api.previewOrder(acct,payload);
        if(r.success&&r.data){setPvId(r.data.PreviewIds||r.data);setResult({ok:true,msg:'Preview OK. Click Place Order to submit.'});}
        else setResult({ok:false,msg:r.error||'Preview failed'});
    }
    async function place(){
        if(!pvId)return;
        const payload={orderType:'SPREADS',legs:[
            {symbol:sym,securityType:'OPTN',callPut:isCall?'CALL':'PUT',expiryDate:sExp,strikePrice:Number(strike),orderAction:'SELL_OPEN',quantity:qty},
            {symbol:sym,securityType:'OPTN',callPut:isCall?'CALL':'PUT',expiryDate:lExp,strikePrice:Number(strike),orderAction:'BUY_OPEN',quantity:qty},
        ],priceType:pType,limitPrice:Number(price),stopPrice:0,orderTerm:dur,allOrNone:false};
        const r=await api.placeOrder(acct,payload,pvId);
        if(r.success)setResult({ok:true,msg:'Order placed!'});else setResult({ok:false,msg:r.error||'Place failed'});
        setPvId(null);
    }
    const symP={NDX:'NDXP',SPX:'SPXP',RUT:'RUTP'}[sym]||sym;
    return h('div',{style:{maxWidth:700,background:C.card,borderRadius:8,border:`1px solid ${C.border}`,padding:16}},
        h('div',{style:{display:'flex',gap:12,alignItems:'center',marginBottom:14}},
            h('input',{style:{...inpS,width:80,fontSize:16,fontWeight:700},value:sym,onChange:e=>setSym(e.target.value.toUpperCase())}),
            h('select',{style:inpS,value:type,onChange:e=>setType(e.target.value)},h('option',{value:'call-calendar'},'Call Calendar'),h('option',{value:'put-calendar'},'Put Calendar')),
        ),
        h('div',{style:{display:'grid',gridTemplateColumns:'60px 1fr 1fr 80px',gap:8,marginBottom:14,fontSize:11}},
            h('span',{style:{color:C.red,fontWeight:700,padding:'6px 0'}},'SELL'),
            h('input',{style:inpS,type:'date',value:sExp,onChange:e=>setSExp(e.target.value)}),
            h('input',{style:inpS,value:strike,onChange:e=>setStrike(e.target.value),placeholder:'Strike'}),
            h('input',{style:inpS,type:'number',value:qty,onChange:e=>setQty(+e.target.value),min:1}),
            h('span',{style:{color:'#007bff',fontWeight:700,padding:'6px 0'}},'BUY'),
            h('input',{style:inpS,type:'date',value:lExp,onChange:e=>setLExp(e.target.value)}),
            h('input',{style:inpS,value:strike,readOnly:true}),
            h('input',{style:inpS,type:'number',value:qty,readOnly:true}),
        ),
        h('div',{style:{display:'flex',gap:10,marginBottom:14,flexWrap:'wrap',alignItems:'center'}},
            h('select',{style:inpS,value:pType,onChange:e=>setPType(e.target.value)},h('option',{value:'NET_CREDIT'},'Limit (Credit)'),h('option',{value:'NET_DEBIT'},'Limit (Debit)'),h('option',{value:'MARKET'},'Market')),
            h('input',{style:{...inpS,width:80},type:'number',step:'0.01',value:price,onChange:e=>setPrice(e.target.value)}),
            h('select',{style:inpS,value:dur,onChange:e=>setDur(e.target.value)},h('option',{value:'GOOD_FOR_DAY'},'Day'),h('option',{value:'GOOD_UNTIL_CANCEL'},'GTC')),
        ),
        h('div',{style:{background:'#0a0a18',padding:10,borderRadius:6,marginBottom:14,fontSize:12,lineHeight:1.6}},
            `Sell -${qty} ${symP} ${sExp||'____-__-__'} $${strike||'____'} ${isCall?'Call':'Put'}`,h('br'),
            `Buy +${qty} ${symP} ${lExp||'____-__-__'} $${strike||'____'} ${isCall?'Call':'Put'}`,h('br'),
            h('span',{style:{color:'#ffc107',fontWeight:600}},`Est ${pType==='NET_CREDIT'?'Credit':'Debit'}: $${price} (${fmt(Number(price)*qty*100)})`),
        ),
        h('div',{style:{display:'flex',gap:8}},
            h('button',{style:{...btnS,background:'#444'},onClick:()=>{setPvId(null);setResult(null);}},'Clear'),
            h('button',{style:btnS,onClick:preview},'Preview'),
            h('button',{style:{...btnS,background:C.green,opacity:pvId?1:0.4},disabled:!pvId,onClick:place},'Place Order'),
        ),
        result&&h('div',{style:{marginTop:10,padding:8,borderRadius:6,background:result.ok?'#1a3a1a':'#3a1111',color:result.ok?C.green:C.red,fontSize:12}},result.msg),
    );
}

// ═══════════════════════════════════════════════
// QUERY DB VIEW
// ═══════════════════════════════════════════════
function QueryView({acct}){
    const [sql,setSql]=useState("SELECT * FROM spreads WHERE status = 'ACTIVE'");
    const [db,setDb]=useState('spreads');
    const [result,setResult]=useState(null);
    async function run(){const r=db==='spreads'?await api.querySpreads(acct,sql):await api.queryData(acct,sql);setResult(r);}
    return h('div',{style:{background:C.card,borderRadius:8,border:`1px solid ${C.border}`,padding:16}},
        h('div',{style:{color:C.accent,fontWeight:700,marginBottom:10,fontSize:13}},'Query Database'),
        h('div',{style:{display:'flex',gap:8,marginBottom:8}},
            h('select',{style:inpS,value:db,onChange:e=>setDb(e.target.value)},h('option',{value:'spreads'},'Spreads DB'),h('option',{value:'data'},'Data DB')),
        ),
        h('textarea',{style:{...inpS,width:'100%',height:70,resize:'vertical',fontFamily:'monospace'},value:sql,onChange:e=>setSql(e.target.value),onKeyDown:e=>{if(e.key==='Enter'&&e.ctrlKey)run();}}),
        h('div',{style:{marginTop:8,display:'flex',gap:8}},
            h('button',{style:btnS,onClick:run},'Execute (Ctrl+Enter)'),
            h('button',{style:{...btnS,background:'#444'},onClick:()=>setSql("SELECT name FROM sqlite_master WHERE type='table'")},'Show Tables'),
        ),
        result&&(result.success
            ?h('div',{style:{marginTop:12,overflowX:'auto',maxHeight:400,overflowY:'auto'}},
                result.columns&&result.columns.length>0?h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:11}},
                    h('thead',null,h('tr',null,result.columns.map(c=>h('th',{key:c,style:thS},c)))),
                    h('tbody',null,(result.rows||[]).map((row,i)=>
                        h('tr',{key:i,style:{background:i%2===0?'#111128':'#0d0d20'}},
                            result.columns.map(c=>h('td',{key:c,style:tdS},String(row[c]??'NULL'))),
                        ),
                    )),
                ):h('div',{style:{color:C.green,fontSize:12}},result.message||'Query executed'),
                h('div',{style:{marginTop:6,color:'#889',fontSize:10}},`${result.rowCount||0} rows`),
            )
            :h('div',{style:{marginTop:10,color:C.red,fontSize:12}},result.error)
        ),
    );
}

// ═══════════════════════════════════════════════
// TRADE HISTORY VIEW
// ═══════════════════════════════════════════════
function TradeHistoryView({data,acct}){
    if(!data||data.length===0)return h('div',{style:{color:'#556',padding:40,textAlign:'center'}},'No closed spreads yet.');
    return h('div',{style:{overflowX:'auto',overflowY:'auto',maxHeight:'calc(100vh - 280px)'}},
        h('div',{style:{color:'#889',fontSize:11,marginBottom:6}},`${data.length} closed spreads`),
        h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:11}},
            h('thead',null,h('tr',null,
                h('th',{style:thS},'ID'),h('th',{style:thS},'Symbol'),h('th',{style:thS},'Type'),
                h('th',{style:thR},'Strike'),h('th',{style:thS},'Created'),h('th',{style:thS},'Closed'),
                h('th',{style:thR},'Short Cost'),h('th',{style:thR},'Long Cost'),
                h('th',{style:thR},'Margin'),h('th',{style:thS},'Notes'),
            )),
            h('tbody',null,data.map((s,i)=>
                h('tr',{key:s.spread_id,style:{background:i%2===0?'#111128':'#0d0d20'}},
                    h('td',{style:{...tdS,color:C.accent,fontWeight:700}},s.spread_id),
                    h('td',{style:tdS},s.symbol),
                    h('td',{style:tdS},h('span',{style:{padding:'2px 8px',borderRadius:3,fontSize:10,fontWeight:600,background:s.option_type==='CALL'?C.green:C.red,color:'#fff'}},s.option_type)),
                    h('td',{style:tdR},'$'+fmtInt(s.short_strike)),
                    h('td',{style:tdS},s.created_at?.split('T')[0]),
                    h('td',{style:tdS},s.closed_at?.split('T')[0]),
                    h('td',{style:tdR},s.short_cost?fmt(s.short_cost):'—'),
                    h('td',{style:tdR},s.long_cost?fmt(s.long_cost):'—'),
                    h('td',{style:tdR},s.margin_value?fmt(s.margin_value):'—'),
                    h('td',{style:{...tdS,maxWidth:150,overflow:'hidden',textOverflow:'ellipsis',color:'#889'}},s.notes||''),
                ),
            )),
        ),
    );
}

// ═══════════════════════════════════════════════
// API LOG VIEW
// ═══════════════════════════════════════════════
function ApiLogView({acct}){
    const [logs,setLogs]=useState([]);
    useEffect(()=>{api.getLogs(acct).then(r=>{if(r.success)setLogs(r.data||[]);});},[acct]);
    return h('div',{style:{overflowY:'auto',maxHeight:'calc(100vh - 280px)'}},
        h('div',{style:{display:'flex',gap:8,marginBottom:8}},
            h('button',{style:btnS,onClick:()=>api.getLogs(acct).then(r=>{if(r.success)setLogs(r.data||[]);})},'Refresh Logs'),
            h('span',{style:{color:'#889',fontSize:11,lineHeight:'30px'}},`${logs.length} entries`),
        ),
        logs.length>0?h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:11}},
            h('thead',null,h('tr',null,
                h('th',{style:thS},'Time'),h('th',{style:thS},'Endpoint'),h('th',{style:thS},'Method'),
                h('th',{style:thR},'Status'),h('th',{style:thR},'Size'),h('th',{style:thR},'Duration'),h('th',{style:thS},'Error'),
            )),
            h('tbody',null,logs.map((l,i)=>
                h('tr',{key:i,style:{background:i%2===0?'#111128':'#0d0d20'}},
                    h('td',{style:tdS},l.timestamp||'—'),
                    h('td',{style:{...tdS,maxWidth:300,overflow:'hidden',textOverflow:'ellipsis'}},l.endpoint||'—'),
                    h('td',{style:tdS},l.method||'—'),
                    h('td',{style:{...tdR,color:l.status_code>=400?C.red:C.green}},l.status_code||'—'),
                    h('td',{style:tdR},l.response_size?fmtInt(l.response_size):'—'),
                    h('td',{style:tdR},l.duration_ms?l.duration_ms+'ms':'—'),
                    h('td',{style:{...tdS,color:C.red}},l.error||''),
                ),
            )),
        ):h('div',{style:{color:'#556',padding:20}},'No API log entries yet.'),
    );
}

// ═══════════════════════════════════════════════
// MAIN APP
// ═══════════════════════════════════════════════
// ═══════════════════════════════════════════════
// CALENDAR SPREADS VIEW (uses cached option chains data)
// ═══════════════════════════════════════════════
function CalendarSpreadsView({acct}){
    const [customStrikes,setCustomStrikes]=useState('');
    const [minFilter,setMinFilter]=useState('');
    const minFilterVal=parseFloat(minFilter)||0;
    const [data,setData]=useState(()=>{
        if(_ocCache.allChains.length>0&&_ocCache.underlyingPrice)
            return{chains:_ocCache.allChains,price:_ocCache.underlyingPrice,sym:_ocCache.sym};
        return null;
    });

    // Poll for cache updates (data loaded in Option Chains tab or periodic refresh)
    useEffect(()=>{
        function check(){
            if(_ocCache.allChains.length>0&&_ocCache.underlyingPrice){
                setData(prev=>{
                    if(prev&&prev.chains===_ocCache.allChains)return prev;
                    return{chains:_ocCache.allChains,price:_ocCache.underlyingPrice,sym:_ocCache.sym};
                });
            }
        }
        check();
        const iv=setInterval(check,3000);
        return()=>clearInterval(iv);
    },[]);

    if(!data||!data.price)return h('div',{style:{color:'#889',padding:40,textAlign:'center'}},'No option chains data available. Please load data in the Option Chains tab first.');

    const underlying=data.price;
    // Build strike list using offsets from reference app defaults
    const above=[1000,1500,2000];const below=[1000,1500,2000,2500,3000];
    let strikes=[];
    above.forEach(off=>{strikes.push(Math.round((underlying+off)/100)*100);});
    below.forEach(off=>{strikes.push(Math.round((underlying-off)/100)*100);});
    if(customStrikes){customStrikes.split(',').forEach(s=>{const v=parseInt(s.trim());if(!isNaN(v)&&!strikes.includes(v))strikes.push(v);});}
    strikes.sort((a,b)=>b-a);

    // Build option lookup: Map<expiryDateStr, Map<strike, {call,put}>>
    const optionLookup=useMemo(()=>{
        const lookup=new Map();
        data.chains.forEach(chain=>{
            const ex=chain.expiryDate;
            const key=`${ex.year}-${String(ex.month).padStart(2,'0')}-${String(ex.day).padStart(2,'0')}`;
            const strikeMap=new Map();
            chain.optionPairs.forEach(pair=>{
                const c=pair.Call||pair.call;const p=pair.Put||pair.put;
                const s=parseFloat((c||p)?.strikePrice);
                if(!isNaN(s))strikeMap.set(s,{call:c||null,put:p||null});
            });
            lookup.set(key,{strikeMap,expiryDate:ex});
        });
        return lookup;
    },[data]);

    // Get sorted expiry date keys
    const expiryKeys=useMemo(()=>[...optionLookup.keys()].sort(),[optionLookup]);

    // Calculate spread: (leg1 mid) - (leg2 mid), where leg2 is spreadDays before leg1
    function calcSpread(strike,leg1Key,spreadDays){
        const leg1Idx=expiryKeys.indexOf(leg1Key);
        const leg2Idx=leg1Idx-spreadDays;
        if(leg2Idx<0)return null;
        const leg2Key=expiryKeys[leg2Idx];
        const isCall=strike>underlying;
        const side=isCall?'call':'put';
        const l1Data=optionLookup.get(leg1Key)?.strikeMap?.get(strike);
        const l2Data=optionLookup.get(leg2Key)?.strikeMap?.get(strike);
        if(!l1Data||!l2Data)return null;
        const l1=l1Data[side];const l2=l2Data[side];
        if(!l1||!l2)return null;
        const l1Mid=((l1.bid||0)+(l1.ask||0))/2;
        const l2Mid=((l2.bid||0)+(l2.ask||0))/2;
        const illiquid=(l1.bid||0)===0&&(l2.bid||0)===0;
        return{value:l1Mid-l2Mid,illiquid,
            type:isCall?'Call':'Put',leg1Key,leg2Key,
            l1Bid:l1.bid||0,l1Ask:l1.ask||0,l1Mid,
            l2Bid:l2.bid||0,l2Ask:l2.ask||0,l2Mid};
    }

    // Format expiry date header
    function fmtExpHdr(key){const[,m,d]=key.split('-');return`${parseInt(m)}/${parseInt(d)}`;}

    const spreadDayOptions=[1,2,3,4,5];

    return h('div',null,
        h('div',{style:{display:'flex',gap:10,marginBottom:8,alignItems:'center',flexWrap:'wrap',fontSize:11}},
            h('span',{style:{color:C.accent,fontWeight:700,fontSize:12}},`${data.sym}: $${underlying.toFixed(2)}`),
            h('span',{style:{color:'#889'}},`${strikes.length} strikes | ${expiryKeys.length} expiries`),
            h('span',{style:{color:'#889'}},'Custom strikes:'),
            h('input',{style:{...inpS,width:160,fontSize:10},placeholder:'e.g. 21000,22000',value:customStrikes,onChange:e=>setCustomStrikes(e.target.value)}),
            h('span',{style:{color:'#889',marginLeft:8}},'Min value:'),
            h('input',{style:{...inpS,width:60,fontSize:10,textAlign:'right'},type:'number',step:'0.01',placeholder:'0.00',value:minFilter,onChange:e=>setMinFilter(e.target.value)}),
        ),
        h('div',{style:{overflowX:'auto',overflowY:'auto',maxHeight:'calc(100vh - 300px)'}},
            h('table',{style:{borderCollapse:'collapse',fontSize:10,whiteSpace:'nowrap'}},
                h('thead',null,h('tr',null,
                    h('th',{style:{...thS,position:'sticky',left:0,zIndex:2,background:'#0d0d20',minWidth:70}},'Strike'),
                    h('th',{style:{...thS,position:'sticky',left:70,zIndex:2,background:'#0d0d20',minWidth:50}},'Spread'),
                    expiryKeys.map((k,ki)=>{
                        const d=new Date(k);const isWeekStart=d.getDay()===1&&ki>0;
                        return h('th',{key:k,style:{...thR,fontSize:9,minWidth:50,padding:'4px 3px',borderLeft:isWeekStart?'2px solid #4a4a7e':'none'}},fmtExpHdr(k));
                    }),
                )),
                h('tbody',null,strikes.map((strike,si)=>{
                    const isCall=strike>underlying;
                    const strikeBg=isCall?'#1a3a1a':'#3a1a1a';
                    return h(Fragment,{key:strike},
                        spreadDayOptions.map((sd,sdi)=>{
                            const isFirstRow=sdi===0;
                            const strikeBorder=isFirstRow?'3px solid #4a4a7e':'none';
                            const baseBg=sdi%2===0?'#111128':'#0d0d20';
                            return h('tr',{key:`${strike}-${sd}`,style:{background:baseBg,borderTop:strikeBorder,cursor:'default'},
                                onMouseEnter:e=>{e.currentTarget.style.background='#1a1a4e';},
                                onMouseLeave:e=>{e.currentTarget.style.background=baseBg;}},
                            isFirstRow&&h('td',{rowSpan:5,style:{...tdS,position:'sticky',left:0,zIndex:1,background:strikeBg,color:'#fff',fontWeight:700,fontSize:11,textAlign:'center',borderRight:'2px solid #2a2a5e',borderTop:strikeBorder}},
                                '$'+strike.toLocaleString()),
                            h('td',{style:{...tdS,position:'sticky',left:70,zIndex:1,background:'inherit',borderRight:'1px solid #2a2a5e',fontSize:10,color:'#aab',borderTop:isFirstRow?strikeBorder:'none'}},`${sd}D`),
                            expiryKeys.map((k,ki)=>{
                                const d=new Date(k);const isWeekStart=d.getDay()===1&&ki>0;
                                const sp=calcSpread(strike,k,sd);
                                const wkBorder=isWeekStart?'2px solid #4a4a7e':'none';
                                if(!sp)return h('td',{key:k,style:{...tdR,padding:'2px 3px',color:'#444',borderLeft:wkBorder}},'--');
                                const tip=`${sp.type} $${strike.toLocaleString()} | ${sd}-Day Calendar Spread\n`
                                    +`\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\n`
                                    +`             Bid       Ask       Mid\n`
                                    +`Long  ${fmtExpHdr(sp.leg1Key).padEnd(5)}  $${sp.l1Bid.toFixed(2).padStart(7)}  $${sp.l1Ask.toFixed(2).padStart(7)}  $${sp.l1Mid.toFixed(2).padStart(7)}\n`
                                    +`Short ${fmtExpHdr(sp.leg2Key).padEnd(5)}  $${sp.l2Bid.toFixed(2).padStart(7)}  $${sp.l2Ask.toFixed(2).padStart(7)}  $${sp.l2Mid.toFixed(2).padStart(7)}\n`
                                    +`\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\n`
                                    +`Spread Value: $${sp.value.toFixed(2)}${sp.illiquid?' (illiquid)':''}`;
                                const belowMin=minFilterVal>0&&sp.value<minFilterVal;
                                return h('td',{key:k,title:tip,style:{...tdR,padding:'2px 3px',color:belowMin?'#333':'#ccd',opacity:sp.illiquid?0.4:1,fontStyle:sp.illiquid?'italic':'normal',borderLeft:wkBorder}},sp.value.toFixed(2));
                            }),
                        );}),
                    );
                })),
            ),
        ),
    );
}

// ═══════════════════════════════════════════════
// LOGIN GATE
// ═══════════════════════════════════════════════
function LoginGate({children}){
    const [checking,setChecking]=useState(true);
    const [loggedIn,setLoggedIn]=useState(false);
    const [user,setUser]=useState('');
    const [pass,setPass]=useState('');
    const [err,setErr]=useState('');
    const [submitting,setSubmitting]=useState(false);

    useEffect(()=>{
        fetch('/api/login-config').then(r=>r.json()).then(d=>{
            if(!d.enabled){setLoggedIn(true);}
            setChecking(false);
        }).catch(()=>setChecking(false));
    },[]);

    async function handleLogin(e){
        if(e)e.preventDefault();
        setSubmitting(true);setErr('');
        try{
            const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:user,password:pass})});
            const d=await r.json();
            if(d.success)setLoggedIn(true);
            else setErr(d.error||'Login failed');
        }catch(ex){setErr('Connection error');}
        setSubmitting(false);
    }

    if(checking)return h('div',{style:{display:'flex',alignItems:'center',justifyContent:'center',minHeight:'100vh',background:'#0a0a1a',color:'#5dade2',fontSize:14}},'Loading...');
    if(loggedIn)return children;

    return h('div',{style:{display:'flex',alignItems:'center',justifyContent:'center',minHeight:'100vh',background:'#0a0a1a',fontFamily:"'JetBrains Mono','SF Mono',Consolas,monospace"}},
        h('div',{style:{background:'#111128',border:'1px solid #1a5276',borderRadius:12,padding:32,width:340,boxShadow:'0 8px 32px rgba(0,0,0,0.6)'}},
            h('div',{style:{textAlign:'center',marginBottom:24}},
                h('div',{style:{fontSize:20,fontWeight:700,color:'#5dade2',letterSpacing:1,marginBottom:4}},'⬡ E*TRADE MONITOR'),
                h('div',{style:{color:'#667',fontSize:11}},'v5.22.2 Web Edition'),
            ),
            h('div',{style:{marginBottom:16}},
                h('label',{style:{color:'#889',fontSize:11,display:'block',marginBottom:4}},'Username'),
                h('input',{type:'text',style:{...inpS,width:'100%',padding:'8px 12px',boxSizing:'border-box'},value:user,autoFocus:true,
                    onChange:e=>setUser(e.target.value),onKeyDown:e=>e.key==='Enter'&&handleLogin()}),
            ),
            h('div',{style:{marginBottom:20}},
                h('label',{style:{color:'#889',fontSize:11,display:'block',marginBottom:4}},'Password'),
                h('input',{type:'password',style:{...inpS,width:'100%',padding:'8px 12px',boxSizing:'border-box'},value:pass,
                    onChange:e=>setPass(e.target.value),onKeyDown:e=>e.key==='Enter'&&handleLogin()}),
            ),
            h('button',{style:{...btnS,width:'100%',padding:'10px 0',fontSize:13,background:'#1a5276',fontWeight:700},
                onClick:handleLogin,disabled:submitting},submitting?'Signing in...':'Sign In'),
            err&&h('div',{style:{marginTop:12,color:'#dc3545',fontSize:11,textAlign:'center'}},err),
        ),
    );
}

function App(){
    const [config,setConfig]=useState(null);
    const [acct,setAcct]=useState('2');
    const [tab,setTab]=useState('Spreads');
    const [auth,setAuth]=useState({'1':false,'2':false});
    const [authStep,setAuthStep]=useState(null);
    const [code,setCode]=useState('');
    const [wsOk,setWsOk]=useState(false);
    const [lastRefresh,setLastRefresh]=useState(null);
    const [err,setErr]=useState(null);
    const [bal,setBal]=useState({});
    const [spreads,setSpreads]=useState({});
    const [closedSpr,setClosedSpr]=useState({});
    const [lots,setLots]=useState({});
    const [orders,setOrders]=useState({});
    const [positions,setPositions]=useState({});
    const [marginData,setMarginData]=useState({}); // symbol -> margin, persists across tabs

    useEffect(()=>{(async()=>{
        const cfg=await api.getConfig();if(cfg.success)setConfig(cfg.data);
        for(const a of['1','2']){const s=await api.getStatus(a);if(s.success&&s.data.isAuthenticated)setAuth(p=>({...p,[a]:true}));}
    })();},[]);

    useEffect(()=>{
        // WS may already be connected before React mounts
        if(ws.ws&&ws.ws.readyState===WebSocket.OPEN)setWsOk(true);
        const u1=ws.on('connected',()=>setWsOk(true));
        const u2=ws.on('disconnected',()=>setWsOk(false));
        const u3=ws.on('refresh',d=>{setLastRefresh(d);if(d.accountNum===acct){loadData(acct);if(d.hasOptionChainsBundle)loadOptionChainsBundle(acct);}});
        return()=>{u1();u2();u3();};
    },[acct]);

    useEffect(()=>{if(auth[acct])loadData(acct);},[acct,auth]);

    async function loadData(a){
        try{
            const[b,sp,csp,lo,or,pos]=await Promise.all([api.getBalances(a),api.getActiveSpreads(a),api.getClosedSpreads(a,{}),api.getLots(a),api.getOrders(a),api.getPositions(a)]);
            if(b.success)setBal(p=>({...p,[a]:b.data}));
            if(sp.success)setSpreads(p=>({...p,[a]:sp.data}));
            if(csp.success)setClosedSpr(p=>({...p,[a]:csp.data}));
            if(lo.success)setLots(p=>({...p,[a]:lo.data||[]}));
            if(or.success)setOrders(p=>({...p,[a]:or.data||[]}));
            if(pos.success)setPositions(p=>({...p,[a]:pos.data||[]}));
        }catch(e){console.error('[loadData] Error:',e);}
        // Load option chains bundle from server cache
        loadOptionChainsBundle(a);
    }

    async function loadOptionChainsBundle(a){
        try{
            const r=await api.getOptionChainsBundle(a);
            if(r.success&&r.data&&r.data.allChains){
                const d=r.data;
                _ocCache.allChains=d.allChains;_ocCache.underlyingPrice=d.underlyingPrice;
                _ocCache.expiries=d.expiries||[];_ocCache.sym=d.sym||'NDX';_ocCache.loaded=true;
                _ocCache.timestamp=d.timestamp;
                // Trigger re-render for any component watching cache
                _ocCache._rev=(_ocCache._rev||0)+1;
            }
        }catch(e){console.error('[loadOptionChainsBundle] Error:',e);}
    }

    async function startAuth(){
        const r=await api.startAuth(acct);
        if(r.success&&r.data?.authUrl){setAuthStep(r.data);window.open(r.data.authUrl,'_blank');}
        else setErr(r.error||r.data?.error||'Auth failed');
    }
    async function completeAuth(){
        if(!code)return;
        const r=await api.completeAuth(acct,code);
        if(r.success){setAuth(p=>({...p,[acct]:true}));setAuthStep(null);setCode('');loadData(acct);}
        else setErr(r.error||'Auth failed');
    }

    const isAuth=auth[acct];
    const acctName=config?.accounts?.[acct]?.name||`Account ${acct}`;
    const b=bal[acct];
    const bv=path=>{if(!b)return null;let v=b;for(const p of path.split('.'))v=v?.[p];return typeof v==='number'?v:null;};
    const liqEq=bv('Computed.PortfolioMargin.liquidatingEquity');
    const hReq=bv('Computed.PortfolioMargin.totalHouseRequirement');
    const excess=bv('Computed.PortfolioMargin.houseExcessEquity');
    const netMV=bv('Computed.RealTimeValues.netMv');
    const hPct=liqEq&&hReq?((hReq/liqEq)*100).toFixed(1):null;
    const nf=getNextFOMC(),nh=getNextHoliday();

    useEffect(()=>{const el=document.getElementById('loading');if(el)el.style.display='none';},[]);

    // Auto-clear error after 8 seconds
    useEffect(()=>{if(err){const t=setTimeout(()=>setErr(null),8000);return()=>clearTimeout(t);}},[err]);

    const sl={color:'#8899aa',fontWeight:600,marginRight:4};

    return h('div',{style:{fontFamily:"'JetBrains Mono','SF Mono',Consolas,monospace",background:C.bg,color:C.text,minHeight:'100vh',fontSize:12}},
        // Header
        h('div',{style:{background:C.hdr,padding:'10px 16px',display:'flex',alignItems:'center',justifyContent:'space-between',borderBottom:'2px solid #1a5276',boxShadow:'0 2px 12px rgba(0,0,0,0.4)'}},
            h('div',{style:{display:'flex',alignItems:'center',gap:12}},
                h('span',{style:{fontSize:16,fontWeight:700,color:C.accent,letterSpacing:1}},'⬡ E*TRADE MONITOR'),
                h('span',{style:{fontSize:10,color:'#5dade2'}},'v5.22.2'),
                h('span',{style:{color:wsOk?C.green:C.red,fontSize:10,fontWeight:600}},wsOk?'● Connected':'● Disconnected'),
            ),
            h('div',{style:{display:'flex',gap:8,alignItems:'center'}},
                isAuth
                    ?h(Fragment,null,
                        h('span',{style:{color:C.green,fontSize:11}},'✓ Authenticated'),
                        lastRefresh&&h('span',{style:{color:'#667',fontSize:10}},`Last: ${new Date(lastRefresh.lastRefresh||lastRefresh.timestamp).toLocaleTimeString()}`),
                        h('button',{style:btnS,onClick:()=>api.refresh(acct)},'↻ Refresh'),
                    )
                    :authStep
                        ?h('div',{style:{display:'flex',gap:6,alignItems:'center'}},
                            h('input',{style:{...inpS,width:160},placeholder:'Paste verification code',value:code,autoFocus:true,onChange:e=>setCode(e.target.value),onKeyDown:e=>e.key==='Enter'&&completeAuth()}),
                            h('button',{style:{...btnS,background:C.green},onClick:completeAuth},'Submit'),
                        )
                        :h('button',{style:{...btnS,background:C.green},onClick:startAuth},'Connect'),
            ),
        ),
        // Summary bar
        isAuth&&b&&h('div',{style:{background:C.card,padding:'8px 16px',display:'flex',flexWrap:'wrap',fontSize:11,borderBottom:`1px solid ${C.border}`,alignItems:'center',justifyContent:'space-between'}},
            h('div',{style:{display:'flex',flexWrap:'wrap',gap:'6px 16px',alignItems:'center'}},
                h('span',null,h('span',{style:sl},'Account:'),h('span',{style:{color:C.accent,fontWeight:700}},acctName)),
                liqEq!=null&&h('span',null,h('span',{style:sl},'Liq Equity:'),fmt(liqEq)),
                hReq!=null&&h('span',null,h('span',{style:sl},'House Req:'),fmt(hReq),hPct&&h('span',{style:{...badgeS,marginLeft:4}},hPct+'%')),
                excess!=null&&h('span',null,h('span',{style:sl},'Excess:'),h('span',{style:{color:C.green}},fmt(excess))),
                netMV!=null&&h('span',null,h('span',{style:sl},'Net MV:'),fmt(netMV)),
                _ocCache.underlyingPrice&&h('span',null,h('span',{style:sl},(_ocCache.sym||'NDX')+':'),h('span',{style:{color:C.accent,fontWeight:700}},'$'+_ocCache.underlyingPrice.toFixed(2))),
            ),
            h('div',{style:{display:'flex',flexWrap:'wrap',gap:'6px 16px',alignItems:'center'}},
                nf&&h('span',{style:{color:C.red}},h('b',null,'FED: '),h('span',{style:badgeS},nf.l),' in ',h('span',{style:badgeS},nf.days+'d')),
                nh&&h('span',{style:{color:C.red}},h('b',null,'Holiday: '),h('span',{style:badgeS},nh.l),' in ',h('span',{style:badgeS},nh.days+'d')),
            ),
        ),
        // Account tabs
        h('div',{style:{display:'flex',padding:'8px 16px 0',gap:4,background:'#0d0d20'}},
            config&&Object.entries(config.accounts).reverse().map(([n,a])=>
                h('button',{key:n,style:{padding:'6px 18px',background:acct===n?'#1a1a3e':'#0a0a18',color:acct===n?C.accent:'#667',border:`1px solid ${acct===n?'#1a5276':'#1e1e2e'}`,borderRadius:'6px 6px 0 0',cursor:'pointer',fontWeight:acct===n?700:400,fontSize:11,fontFamily:'inherit'},onClick:()=>setAcct(n)},a.name),
            ),
        ),
        // Nav tabs
        h('div',{style:{display:'flex',gap:0,padding:'0 16px',background:'#1a1a3e',borderBottom:'2px solid #2a2a5e',flexWrap:'wrap'}},
            TABS.map(t=>h('button',{key:t,style:{padding:'7px 14px',background:tab===t?'#2a2a5e':'transparent',color:tab===t?C.accent:'#889',border:'none',borderBottom:tab===t?`2px solid ${C.accent}`:'2px solid transparent',cursor:'pointer',fontWeight:tab===t?700:400,fontSize:11,fontFamily:'inherit',marginBottom:-2},onClick:()=>setTab(t)},t)),
        ),
        // Body
        h('div',{style:{padding:'12px 16px'}},
            !isAuth
                ?h('div',{style:{textAlign:'center',color:'#556',padding:60,fontSize:13}},
                    h('div',{style:{fontSize:40,marginBottom:12,opacity:0.3}},'🔒'),
                    'Not connected. Click ',h('b',null,'Connect'),' to authenticate with E*TRADE.',
                    authStep&&h('div',{style:{marginTop:12,color:'#5dade2'}},'Auth page opened in browser. Paste the verification code above.'),
                    err&&h('div',{style:{marginTop:12,color:C.red}},typeof err==='string'?err:JSON.stringify(err)),
                )
                :h('div',null,
                    tab==='Spreads'&&h(SpreadsView,{lots:lots[acct]||[],orders:orders[acct]||[],positions:positions[acct]||[],marginData,acct,displayConfig:config?.display}),
                    tab==='Trade History'&&h(TradeHistoryView,{data:closedSpr[acct]||[],acct}),
                    tab==='Lots'&&h(LotsView,{data:lots[acct]||[],positions:positions[acct]||[],orders:orders[acct]||[],marginData,setMarginData}),
                    tab==='Orders'&&h(OrdersView,{data:orders[acct]||[]}),
                    tab==='Order Entry'&&h(OrderEntryView,{acct}),
                    tab==='Option Chains'&&h(OptionChainsView,{acct}),
                    tab==='Calendar Spreads'&&h(CalendarSpreadsView,{acct}),
                    tab==='API Log'&&h(ApiLogView,{acct}),
                    tab==='Query DB'&&h(QueryView,{acct}),
                    ['Analysis','Raw Data'].includes(tab)&&h('div',{style:{color:'#889',padding:20,textAlign:'center',border:'1px dashed #2a2a5e',borderRadius:8}},`${tab} — available in future update.`),
                ),
        ),
        // Error toast
        err&&h('div',{style:{position:'fixed',bottom:20,right:20,background:'#3a1111',border:`1px solid ${C.red}`,borderRadius:8,padding:'10px 16px',color:C.red,fontSize:12,maxWidth:400,zIndex:1000,cursor:'pointer'},onClick:()=>setErr(null)},typeof err==='string'?err:JSON.stringify(err)),
    );
}

// ── ERROR BOUNDARY ──
class ErrorBoundary extends React.Component{
    constructor(props){super(props);this.state={hasError:false,error:null};}
    static getDerivedStateFromError(error){return{hasError:true,error};}
    componentDidCatch(error,info){console.error('[ErrorBoundary]',error,info);}
    render(){
        if(this.state.hasError){
            return h('div',{style:{padding:40,color:'#dc3545',fontFamily:'monospace',background:'#0a0a1a',minHeight:'100vh'}},
                h('h2',null,'Something went wrong'),
                h('pre',{style:{fontSize:12,color:'#e0e0e0',whiteSpace:'pre-wrap'}},String(this.state.error)),
                h('button',{style:{marginTop:16,padding:'8px 16px',background:'#007bff',color:'#fff',border:'none',borderRadius:4,cursor:'pointer'},
                    onClick:()=>{this.setState({hasError:false,error:null});}
                },'Try Again'),
            );
        }
        return this.props.children;
    }
}

// ── MOUNT ──
const root=ReactDOM.createRoot(document.getElementById('root'));
root.render(h(ErrorBoundary,null,h(LoginGate,null,h(App))));
