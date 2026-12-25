export function settings(env){
 const {DESK_ORIGIN:origin,DATA_REPO:repo,DATA_BRANCH:branch='main',VAULT_NAME:vaultName='yanjian-v1'}=env
 const owner=Number(env.OWNER_ID), repoId=Number(env.DATA_REPO_ID)
 if(!origin||new URL(origin).origin!==origin||!origin.startsWith('https://')||
    typeof repo!=='string'||!/^[\w-]+\/[\w.-]+$/.test(repo)||/\/\.{1,2}$/.test(repo)||
    ![owner,repoId].every(x=>Number.isSafeInteger(x)&&x>0)||
    typeof branch!=='string'||!/^[\w-][\w.-]{0,119}$/.test(branch)||branch.includes('..')||
    !/^[\w-]{1,80}$/.test(vaultName))throw Error('Invalid deployment configuration')
 return {origin,owner,repoId,repo,branch,vaultName,api:'https://api.github.com/repos/'+repo}
}
