/* One pinned official SDK handles PKCE, callbacks and session refresh.
   No authorization decisions come from client user metadata. */
(() => {
  // Development-only default; production provides its explicit configuration first.
  // Development SMTP and templates configured by commissioner; delivery testing enabled.
  window.leagueEnvironment ??= Object.freeze({emailEnabled:true});
  const url = window.leagueEnvironment?.url ?? 'https://raserfohfszawcrdbthg.supabase.co';
  const key = window.leagueEnvironment?.key ?? 'sb_publishable_UCGdAfupRNgOEv9CnEfypg_hp36MzRg';
  const redirectTo = window.leagueEnvironment?.redirectTo ?? 'https://tyler-slaven.github.io/unbenanter/prototype/';
  let client;
  const getClient = () => {
    if (!window.supabase?.createClient) throw new Error('The authentication client could not load. Refresh and try again.');
    return client ??= window.supabase.createClient(url,key,{
      auth:{flowType:'pkce',detectSessionInUrl:true,persistSession:true,autoRefreshToken:true}
    });
  };
  function unwrap({data,error}) {
    if(error)throw new Error(error.message||'The request failed.');
    return data;
  }
  async function rpc(name,params={}) {
    return unwrap(await getClient().rpc(name,params));
  }
  function start(listener) {
    const c=getClient();
    // Schedule outside the auth callback; Supabase auth locks must not be
    // held while an awaited RPC tries to retrieve a session.
    c.auth.onAuthStateChange((event,session)=>setTimeout(()=>listener(session,event),0));
  }
  async function discord() {
    sessionStorage.setItem((window.leagueEnvironment?.production?'unbenannter-prod-return':'unbenannter-return'),'my-team');
    unwrap(await getClient().auth.signInWithOAuth({provider:'discord',options:{redirectTo}}));
  }
  async function email(address) {
    if(window.leagueEnvironment?.emailEnabled!==true)throw Error('Email sign-in is not enabled for this league. Continue with Discord.');
    unwrap(await getClient().auth.signInWithOtp({email:address,options:{shouldCreateUser:true}}));
  }
  async function verifyEmail(address,token) {
    if(window.leagueEnvironment?.emailEnabled!==true)throw Error('Email sign-in is not enabled for this league. Continue with Discord.');
    if(!address||!/^\d{6}$/.test(token))throw Error('Enter your six-digit verification code.');
    try{sessionStorage.setItem((window.leagueEnvironment?.production?'unbenannter-prod-return':'unbenannter-return'),'my-team');}catch(_){/* the SDK still controls session persistence */}
    const data=unwrap(await getClient().auth.verifyOtp({email:address,token,type:'email'}));
    if(!data?.session?.user)throw Error('Sign-in did not finish. Request a new code and try again.');
    // The SDK persists and refreshes this session, exactly as it does for Discord.
  }
  async function signOut(){unwrap(await getClient().auth.signOut({scope:'local'}));}
  window.leagueAuth={start,discord,email,verifyEmail,signOut,rpc};
})();
