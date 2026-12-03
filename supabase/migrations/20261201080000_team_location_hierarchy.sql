-- Add authoritative parent-area metadata to already-authorized location options.
-- This does not change which locations can be viewed or granted.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $hierarchy$
declare original text; definition text;
begin
 original:=pg_get_functiondef('checkit_private.team_location_options(uuid)'::regprocedure);
 definition:=replace(original,$old$'kind','building','id',b.id,'label'$old$,$new$'kind','building','parent_id',b.area_id,'parent_label',a.name,'id',b.id,'label'$new$);
 definition:=replace(definition,$old$'kind','corridor','id',s.sensor_id,'label'$old$,$new$'kind','corridor','parent_id',coalesce(nullif(btrim(s.area_name),''),'Unassigned Area'),'parent_label',coalesce(nullif(btrim(s.area_name),''),'Unassigned Area'),'id',s.sensor_id,'label'$new$);
 if definition=original then raise exception 'Review the location hierarchy metadata source before release.'; end if;
 execute definition;
end $hierarchy$;
notify pgrst,'reload schema';
commit;
