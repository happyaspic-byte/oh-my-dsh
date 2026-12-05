import {loadConfig, configPath, CATEGORIES, configuredRoutesFor} from './config.js';
import {definitions} from './index.js';
try {
  const config=loadConfig();
  console.log(JSON.stringify({ok:true,node:process.version,targetDsh:'0.2.2-rc.5',configPath:configPath(),config,presets:definitions().map(x=>x.id),categories:Object.fromEntries(CATEGORIES.map(c=>[c,configuredRoutesFor(config,c)])),notice:'Local package/config validation only. Does not prove DSH runtime or provider compatibility.'},null,2));
}catch(err){console.error(err.message);process.exitCode=1;}
