"""Run against a fresh disposable PostgreSQL with auth-fixture.sql and all migrations."""
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID

def sql(query):
    return subprocess.run(["psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", query],
                          text=True, check=True, capture_output=True).stdout.strip()

def user(i):
    return UUID(int=i)

def member(i, command):
    return sql(f"set role authenticated; set request.jwt.claim.sub='{user(i)}'; {command}")

def expect(query, value):
    result=sql(query)
    assert result == value, (result,value)

# Local fixture only. Refuse a database with existing users.
expect("select count(*) from auth.users", "0")
for i in range(1,12):
    assert sql(f"select jl_reserve_signup('{i:064x}','{user(i)}')")=="0"
    sql(f"insert into auth.users(id) values ('{user(i)}')")
for i in range(1,10):
    member(i,"select jl_join('成员')")
for i in range(9):
    member(3,"select jl_question(1,0,'试题',array['甲','乙'],array[1],true)")
for i in [1,2]:
    for q in range(1,10):
        member(i,f"select jl_answer({q},0,array[1])")
with ThreadPoolExecutor(2) as pool:
    list(pool.map(lambda i: member(i,"select jl_join('新成员')"), [10,11]))
expect("select count(*) from jiulou.members where floor=2","2")
expect("select count(*) from jiulou.members where floor=1","9")
def submit(member_id, pick):
    try:
        return member(member_id, f"select jl_answer(1,0,array[{pick}])->>'gained'")
    except subprocess.CalledProcessError as error:
        if "JL002:" in error.stderr:
            return "exhausted"
        raise

for member_id, pick, expected_credit in [(4, 1, 1), (5, 2, 0)]:
    with ThreadPoolExecutor(8) as pool:
        gains = list(pool.map(lambda _: submit(member_id, pick), range(8)))
    assert gains.count("exhausted") == 6, gains
    assert gains.count("true") == expected_credit, gains
    assert gains.count("false") == 2 - expected_credit, gains
    expect(f"select attempts_used from jiulou.answer_attempts where member='{user(member_id)}' and question=1","2")
    expect(f"select points from jiulou.standing where id='{user(member_id)}'",str(expected_credit))
print("PASS · 并发晋升；同账号并发提交八次只判两次，分数最多加一")

# Independent Edge workers racing to register from the same address.
with ThreadPoolExecutor(6) as pool:
    leases=list(pool.map(lambda i: sql(f"select jl_reserve_signup('{99:064x}','{user(i)}')"),range(100,106)))
assert leases.count("0")==1, leases
