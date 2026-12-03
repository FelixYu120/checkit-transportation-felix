-- Apply once after managed groups. Adds metadata without changing grants.
begin;
select pg_advisory_xact_lock(hashtextextended('checkit:location-hierarchy-release',0));
do $preflight$ begin
 if not exists(select 1 from supabase_migrations.schema_migrations where version='20261201050000') then raise exception 'Install managed groups first.'; end if;
 if exists(select 1 from supabase_migrations.schema_migrations where version='20261201080000') then raise exception 'Location hierarchy is already installed. Do not reapply.'; end if;
end $preflight$;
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
insert into supabase_migrations.schema_migrations(version,name,statements) values('20261201080000','team_location_hierarchy',array[$source$-- Add authoritative parent-area metadata to already-authorized location options.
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
$source$]);
commit;
