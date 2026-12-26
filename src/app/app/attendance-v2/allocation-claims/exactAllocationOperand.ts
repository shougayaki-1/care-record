export function exactAllocationOperand(kindOfUnit:'visit'|'distance'|'actual-cost',value:unknown):value is string{
  if(typeof value!=='string'||/[\s\p{Cc}\p{Cf}\p{Cs}]/u.test(value))return false;
  if(kindOfUnit==='visit')return value==='0'||value==='1';
  if(kindOfUnit==='distance')return /^(?:0|[1-9][0-9]{0,5})(?:\.[0-9]{1,6})?$/u.test(value);
  if(!/^(?:0|[1-9][0-9]{0,7}|100000000)(?:\.[0-9]{1,6})?$/u.test(value))return false;
  const [whole,part='']=value.split('.');
  return whole!=='100000000'||/^0*$/u.test(part);
}
