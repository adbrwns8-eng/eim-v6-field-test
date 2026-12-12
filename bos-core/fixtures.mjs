import { createCore, checkpoints } from './runtime.mjs';
import { inspection, training, shift, dashboard } from './modules.mjs';

export const setup = (options={}) => createCore({
  identity: token => {
    const ids = { 'ridge-employee':'alex', 'ridge-coworker':'sam', 'ridge-plant':'morgan', 'ridge-safety':'robin',
      'ridge-owner':'jordan', 'ridge-mechanic':'casey', 'cedar-employee':'taylor' };
    if(typeof token !== 'string' || !Object.hasOwn(ids,token)) return null;
    return { userId:ids[token], tenantId:token==='cedar-employee'?'cedar':'ridgeback' };
  },
  tenants: {
    ridgeback: {ackVersion:'1', sites:{
      quarry:{members:{alex:'employee',sam:'employee',morgan:'plant',robin:'safety',jordan:'owner',casey:'mechanic'},
        modules:['inspections','training','shift','dashboard']},
      yard:{members:{alex:'employee',jordan:'owner'},modules:['shift','dashboard']}
    }},
    cedar:{ackVersion:'1',sites:{quarry:{members:{taylor:'employee'},modules:['shift','inspections']}}}
  },
  modules:[inspection,training,shift,dashboard], ...options
});
export const ack = {version:'1',checks:[...checkpoints],initials:'QA'};
export const finding = {requestId:'sample-1',type:'vehicle',asset:'WL-04',check:'service_brake_failed',notes:'Loader failed the service-brake check.',photos:['fixture:loader-before']};
