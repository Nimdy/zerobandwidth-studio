import { stillDirectionRevision } from "@/lib/projects/artist-still-direction-authority";
export function artistDirection(inputs=[],text="Artist's exact instructions."){
 const content={version:1,exactInstruction:text,inputs,treatment:{mode:"custom",text:""},compositionText:text,subjectText:""};
 return {...content,revision:stillDirectionRevision(content),acceptedAt:"2026-09-08T00:00:00.000Z"};
}
export const artistIdentityInput={role:"identity",origin:{kind:"character",characterId:"c1",view:"source"},ref:{filename:"identity.png",subfolder:"tests",type:"output"},sha256:"a".repeat(64),byteLength:10};
