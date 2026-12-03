reset role;
select set_config('checkit.test.user','',true);
alter table public.profile add constraint test_auth_profile_delete foreign key(id) references auth.users(id) on delete cascade not valid;
insert into auth.users(id,email,raw_user_meta_data,invited_at) values('60000000-0000-0000-0000-000000000001','synthetic-remove@example.test','{}',null);
