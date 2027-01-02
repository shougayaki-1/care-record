import type {Meta,StoryObj} from '@storybook/react';
import {Stack} from '@/components/ui/mui';
import {AssignmentMcpCandidate} from '@/components/clients/AssignmentMcpCandidate';
import {MemberRoleMcpCandidate} from '@/app/app/accounts/MemberRoleMcpCandidate';
const org='86300000-0000-4000-8000-000000000001',client='86300000-0000-4000-8000-000000000002',a='86300000-0000-4000-8000-000000000003',b='86300000-0000-4000-8000-000000000004',c='86300000-0000-4000-8000-000000000005';
function Example(){
 return <Stack spacing={3} sx={{maxWidth:640,mx:'auto',p:2}}>
   <AssignmentMcpCandidate context={{organizationId:org,clientId:client,staff:[{id:a,name:'合成職員A'},{id:b,name:'合成職員B'}],ids:[a],costs:{[a]:'0'}}} disabled={false} onAdopt={()=>{}}/>
   <MemberRoleMcpCandidate context={{organizationId:org,accountId:client,currentUserId:a,isActive:true,isOwnerAccount:false,roleIds:[b],availableRoles:[{id:b,name:'記録閲覧',is_dangerous:false},{id:c,name:'記録管理',is_dangerous:false}]}} disabled={false} canInspectRoles onAdopt={()=>{}}/>
 </Stack>;
}
const meta:Meta<typeof Example>={title:'MCP/ComparisonSource',component:Example};
export default meta;
type Story=StoryObj<typeof Example>;
export const Synthetic:Story={};
