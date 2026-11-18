import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import api from '../services/api';
import {useAuth} from '../auth/AuthContext';
import {configureFees} from '../config/school';
const FeeContext=createContext<any>(null);
export const useFeeSettings=()=>useContext(FeeContext);
export function FeeProvider({children}:{children:ReactNode}){
 const {user}=useAuth();
 const passwordRequired=!!user?.mustChangePassword;
 const [data,setData]=useState<any>(null),[error,setError]=useState('');const current=useRef<any>(null),request=useRef(0);
 const accept=(next:any)=>{configureFees(next);current.current=next;setData(next);setError('');};
 const refresh=async()=>{const n=++request.current;try{const r=await api.get('/fee-settings/current');if(n===request.current){if(JSON.stringify(current.current)!==JSON.stringify(r.data))accept(r.data);setError('');}return r.data;}catch(e){if(n===request.current&&!current.current)setError('Chargement des tarifs impossible.');throw e;}};
 useEffect(()=>{if(passwordRequired)return;const load=()=>void refresh().catch(()=>{});load();const timer=setInterval(load,60000);window.addEventListener('focus',load);window.addEventListener('academic-year-changed',load);return()=>{++request.current;clearInterval(timer);window.removeEventListener('focus',load);window.removeEventListener('academic-year-changed',load);};},[passwordRequired]);
 if(passwordRequired)return <>{children}</>;
 if(!data)return <div className="p-6">{error||'Chargement des tarifs…'}{error&&<button onClick={()=>void refresh().catch(()=>{})} className="ml-3 underline">Réessayer</button>}</div>;
 return <FeeContext.Provider value={{data,refresh,accept}}>{children}</FeeContext.Provider>;
}
