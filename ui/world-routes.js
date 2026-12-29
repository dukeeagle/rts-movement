import { routeGroups } from "./routes.js";

// A single depth-tested batch for the ground markings, plus pooled pennants.
// Coordinates are in simulation tiles. The parent supplies the map rotation.
export function worldRoutes(T, parent, yaw=0) {
  const root=new T.Group();
  root.rotation.y=yaw;
  parent.add(root);
  const ink=new T.Color(0x462f1c), cream=new T.Color(0xfff2c5),
    gold=new T.Color(0xffc442), red=new T.Color(0xff6847);
  const box=new T.BoxGeometry(), material=new T.MeshBasicMaterial({toneMapped:false});
  const dummy=new T.Object3D();
  const flags=[];
  let batch,count,used;
  function bar(x,z,y,length,width,height,angle,color){
    if(!batch || count===batch.instanceMatrix.count){
      const next=new T.InstancedMesh(box,material,batch?count*2:256);
      next.frustumCulled=false;
      next.instanceMatrix.setUsage(T.DynamicDrawUsage);
      if(batch){
        next.instanceMatrix.array.set(batch.instanceMatrix.array);
        next.setColorAt(0,ink);
        next.instanceColor.array.set(batch.instanceColor.array);
        root.remove(batch);
        batch.dispose();
      }
      root.add(next);
      batch=next;
    }
    dummy.position.set(x,y,z);
    dummy.rotation.y=-angle;
    dummy.scale.set(length,height,width);
    dummy.updateMatrix();
    batch.setMatrixAt(count,dummy.matrix);
    batch.setColorAt(count++,color);
  }
  function stroke(x,z,dx,dz,width,color,level=0){
    const len=Math.hypot(dx,dz);
    if(len<0.0001)return;
    const a=Math.atan2(dz,dx),y=.018+level*.006;
    bar(x+dx/2,z+dz/2,y,len+.015,width+.024,.002,a,ink);
    bar(x+dx/2,z+dz/2,y+.003,len+.008,width,.002,a,color);
  }
  function ring(p,r,color,broken=false){
    const step=Math.PI/12;
    for(let i=0;i<24;i++){
      if(broken && i%4===3)continue;
      const a=i*step,dx=r*Math.cos(a),dz=r*Math.sin(a);
      stroke(p.x+dx,p.y+dz,r*Math.cos(a+step)-dx,r*Math.sin(a+step)-dz,.024,color,2);
    }
  }
  function trail(points,time,color,dashed=false){
    // Measure backwards from each stop to keep the chevrons moving forward
    // as the leader advances. Preserve all of the planner's actual bends.
    let offset=0,next=.17+(.78-(time*.65)%.78);
    for(let i=points.length-1;i>0;i--){
      const a=points[i],b=points[i-1],dx=b.x-a.x,dz=b.y-a.y;
      const length=Math.hypot(dx,dz);
      if(!length)continue;
      const u=dx/length,v=dz/length;
      if(dashed){
        for(let t=-(offset%.22);t<length;t+=.22){
          const start=Math.max(t,0),span=Math.min(t+.12,length)-start;
          if(span>0)stroke(a.x+start*u,a.y+start*v,span*u,span*v,.035,color);
        }
      }else{
        stroke(a.x,a.y,dx,dz,.033,color);
        for(;next<=offset+length;next+=.78){
          const t=next-offset;
          if(t+.1>length)continue;
          for(const side of [-.062,.062])
            stroke(a.x+t*u,a.y+t*v,.095*u-side*v,.095*v+side*u,.032,color,1);
        }
      }
      offset+=length;
    }
  }
  // Use the world point as identity when the queue advances and renumbers.
  let planted = new Map();
  function pennant(p,index,pending,time,age,marker,height){
    let flag=flags[used++];
    if(!flag){
      const canvas=document.createElement("canvas");
      canvas.width=128;canvas.height=96;
      const map=new T.CanvasTexture(canvas);
      map.colorSpace=T.SRGBColorSpace;
      const mesh=new T.Mesh(new T.PlaneGeometry(.43,.33,10,1),new T.MeshBasicMaterial({
        map,alphaTest:.45,side:T.DoubleSide,toneMapped:false
      }));
      mesh.rotation.y=-yaw;
      root.add(mesh);
      flag={mesh,ctx:canvas.getContext("2d")};
      flags.push(flag);
    }
    const {mesh,ctx}=flag;
    const active = index === 1 && !pending;
    const target = marker === "attack";
    const key=index+":"+pending+":"+marker;
    if(flag.key!==key){
      flag.key=key;
      ctx.clearRect(0,0,128,96);
      ctx.beginPath();
      ctx.moveTo(3,4);ctx.lineTo(123,4);ctx.lineTo(103,48);ctx.lineTo(123,92);ctx.lineTo(3,92);ctx.closePath();
      const cloth=ctx.createLinearGradient(0,0,125,0);
      const colors=target ? ["#711b18","#c74927","#8b2018","#af3821"]
        : active ? ["#142e68","#2a62b6","#153574","#2657a2"]
        : ["#522d1b","#995320","#693313","#965226"];
      [0,.32,.73,1].forEach((at,i)=>cloth.addColorStop(at,colors[i]));
      ctx.fillStyle=cloth;
      ctx.fill();
      ctx.strokeStyle="#ffd171";ctx.lineWidth=6;ctx.stroke();
      ctx.font="bold "+(index<100?72:48)+"px Georgia";
      ctx.fillStyle="#fff9de";ctx.textAlign="center";ctx.textBaseline="middle";
      ctx.fillText(String(index),53,50,90);
      mesh.material.map.needsUpdate=true;
    }
    mesh.visible=true;
    // A quick downward plant and short rebound. Pin the hoist and let a
    // travelling fold grow towards the forked end, keeping the number legible.
    const settle=pending ? 0 : Math.max(0,1-age/.26);
    // Marker height is the top of the pole above the ground, in tiles.
    let h=(height ?? (target ? 1.24 : active ? .78 : .71))-.17*settle*settle*Math.cos(age*23);
    const scale=active?1:.9;
    for (let i=0;i<used-1;i++) {
      const other=flags[i].mesh.position;
      if(Math.hypot(other.x-p.x-.22*scale*Math.cos(yaw),
          other.z-p.y-.22*scale*Math.sin(yaw))<.46)
        h=Math.max(h,other.y+.56);
    }
    const pos=mesh.geometry.attributes.position,uv=mesh.geometry.attributes.uv;
    for(let i=0;i<pos.count;i++){
      const u=uv.getX(i), wave=time*5.4+p.x*.8-p.y*.4-u*5;
      pos.setY(i,(uv.getY(i)-.5)*.33+.033*u*Math.sin(wave));
      pos.setZ(i,.055*u*Math.cos(wave));
    }
    pos.needsUpdate=true;
    mesh.scale.setScalar(scale);
    mesh.position.set(p.x+.22*scale*Math.cos(yaw),h-.18*scale,p.y+.22*scale*Math.sin(yaw));
    bar(p.x,p.y,h/2,.035,.035,h,0,ink);
    bar(p.x,p.y,h+.01,.065,.065,.065,0,gold);
    ring(p,target ? .34 : marker ? .22 : .15,target ? red : active ? cream : gold,!!marker);
    if(!pending && age<.32)ring(p,.15+.19*(1-age/.32)**2,gold);
  }
  return function update(units,selected,time,preview,ignore,markers=[]){
    count=used=0;
    const starts=new Map();
    for(const {unit,path} of routeGroups(units,selected)){
      let points=[unit],index=0;
      for(const step of path){
        points.push(step);
        if(!step.destination)continue;
        trail(points,time,index?gold:cream,step.pending);
        if(Math.hypot(step.x-step.destination.x,step.y-step.destination.y)>.18)
          trail([step,step.destination],time,gold,true);
        const key=step.destination.x+","+step.destination.y;
        const start=step.pending ? time : Math.min(time,planted.get(key)??time);
        starts.set(key,start);
        pennant(step.destination,++index,!!step.pending,time,time-start);
        points=[step];
      }
    }
    for(const u of units){
      if(!selected.has(u.id)||!u.path.length||u.path.at(-1).destination||ignore?.has(u.id))continue;
      trail([u,...u.path],time,cream);
    }
    // Later orders have a known destination but no solved route yet.
    // Keep these pins in the same depth-tested batch as the active route.
    for(const {at,index,kind,height} of markers)pennant(at,index,true,time,0,kind,height);
    if(preview){
      const {to,field,formation}=preview;
      const plans=units
        .filter(u=>selected.has(u.id)&&!preview.deferred?.has(u.id))
        .map(u=>({...u,path:u.path.slice()}));
      if(plans.length){
        const before=new Map(plans.map(u=>[u.id,u.path.length]));
        const valid=field.order(plans,to,formation,true);
        if(valid){
          const {unit,path}=routeGroups(plans,selected).next().value;
          const i=before.get(unit.id);
          trail([path[i-1]??unit,...path.slice(i)],time,cream,true);
          for(const u of plans)ring(u.path.at(-1),.085,cream);
        }
        ring(to,.17,valid?gold:red);
        if(!valid)for(const d of [-.08,.08])stroke(to.x-.08,to.y-d,.16,2*d,.035,red,2);
      }else if(preview.deferred?.size)ring(to,.17,field.valid(to)?gold:red,true);
    }
    planted=starts;
    for(let i=used;i<flags.length;i++)flags[i].mesh.visible=false;
    if(batch){
      batch.count=count;
      if(count){
        batch.instanceColor.needsUpdate=true;
        batch.instanceMatrix.needsUpdate=true;
      }
    }
  };
}
