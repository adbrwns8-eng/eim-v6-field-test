// Advisory-only: server-side enforcement is required before production.
export function classifyDeficiency(description, selected='yellow') {
 const s=String(description||'').toLowerCase().replace(/\s+/g,' ').trim();
 const repaired=/\b(repaired|replaced|fixed|corrected)\b/.test(s)&&/\b(tested|verified)\b/.test(s);
 const still=/\b(still|remains|again|not repaired|not fixed)\b/.test(s);
 const active=!repaired||still;
 const critical=[/\bbrakes? (?:failed|not holding|inoperative|not working)\b/,/\b(uncontrolled movement|runaway|rollaway|arc flash|electrocution|electrical shock)\b/,/\b(exposed|bare|loose|damaged)\b.{0,50}\b(live|energized|electrical|wire|wires|conductor)\b/,/\b(live|energized)\b.{0,50}\b(exposed|bare|loose|damaged|wire|wires)\b/,/\b(hydraulic|fuel)\b.{0,40}\b(leak|spray|rupture)\b.{0,40}\b(hot|exhaust|ignition)\b/];
 const elevated=[/\b(hanging|loose|detached|falling)\b.{0,40}\b(light|bracket|guard|assembly)\b/,/\b(leak|crack|broken|missing|damaged)\b/];
 const suggested=active&&critical.some(r=>r.test(s))?'red':active&&elevated.some(r=>r.test(s))?'orange':'yellow';
 const rank={yellow:1,orange:2,red:3};
 const severity=rank[suggested]>rank[selected]?suggested:(rank[selected]?selected:'yellow');
 return {severity,suggested,requiresManagerReview:true,stopUseReview:severity==='red',advisoryOnly:true};
}
