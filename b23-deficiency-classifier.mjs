// Advisory-only: server-side enforcement is required before production.
export function classifyDeficiency(description, selected='yellow') {
 const s=String(description||'').toLowerCase().replace(/\s+/g,' ').trim();
 const repaired=/^(?:[a-z /]+: )?(?:(?:parking|service) )?brakes? (?:were )?(?:repaired|replaced|fixed|corrected) and (?:tested|verified)(?: successfully)?[.!]?$/.test(s);
 const critical=[
  /\bbrakes?\b.{0,38}\b(?:failed|failure|not holding|inoperative|not working|do not work|does not work|no pressure|won't hold|will not hold|cannot hold|can't stop)\b/,
  /\b(?:failed|inoperative|nonfunctional|non-functional) (?:(?:parking|service) brakes?|brakes)\b(?! (?:light|lights|lamp|lamps|indicator|sensor|switch)\b)/,
  /\b(?:no brakes|loss of (?:steering|braking) (?:control|response)|lost (?:steering|braking)|cannot steer|can't steer|uncontrolled movement|runaway|rollaway|roll away|arc flash|arcing|electrocution|electrical shock|structural collapse|imminent collapse|immediate danger)\b/,
  /\bsteering\b.{0,38}\b(?:failed|inoperative|not responding|unresponsive|control lost|will not turn)\b/,
  /\b(?:live|energized)\b.{0,50}\b(?:exposed|bare|loose|damaged|electrical|wire|wires|wiring|conductor|conductors)\b/,
  /\b(?:exposed|bare|loose|damaged|wire|wires|wiring|conductor|conductors)\b.{0,50}\b(?:live|energized)\b/,
  /\b(?:exposed|bare)\b.{0,30}\b(?:wire|wires|wiring|conductor|conductors)\b/
 ];
 const movingGuard=/\b(?:guard|guarding|barrier)\b/.test(s)&&/\b(?:missing|removed|open|broken)\b/.test(s)&&/\b(?:moving|rotating|energized|running|nip point)\b/.test(s);
 const hotLeak=/\b(?:hydraulic|fuel)\b/.test(s)&&/\b(?:leak|leaking|spray|spraying|rupture|ruptured)\b/.test(s)&&/\b(?:hot|exhaust|ignition|fire)\b/.test(s);
 const elevated=/\b(?:hanging|loose|detached|falling|leak|leaking|crack|broken|missing|damaged)\b/.test(s);
 const suggested=repaired?'yellow':critical.some(r=>r.test(s))||movingGuard||hotLeak?'red':elevated?'orange':'yellow';
 const rank={yellow:1,orange:2,red:3};
 const severity=rank[suggested]>rank[selected]?suggested:(rank[selected]?selected:'yellow');
 return {severity,suggested,requiresManagerReview:true,stopUseReview:severity==='red',advisoryOnly:true};
}
