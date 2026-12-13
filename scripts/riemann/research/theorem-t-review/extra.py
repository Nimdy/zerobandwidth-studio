import sys; sys.path.insert(0,'.')
from forms import *
def hK(p):  # forms of disc -p (b odd)
    D=-p; cnt=0; a=1
    while 3*a*a<=-D:
        for b in range(-a+1,a+1):
            if (b*b-D)%(4*a)==0:
                c=(b*b-D)//(4*a)
                if c>=a and math.gcd(math.gcd(a,b),c)==1 and reduce((a,b,c))==(a,b,c): cnt+=1
        a+=1
    return cnt
bad=0
for p in range(7,20000):
    if isprime(p) and p%4==3:
        h=len(classgroup(-4*p)); k=hK(p)
        exp = k if p%8==7 else 3*k
        if h!=exp or h%2==0: bad+=1; print('h mismatch',p,h,k)
print('class number formula mismatches:',bad)
# CSIDH-style p=4*prod(l)-1: order of [prod l_i]
from functools import reduce as fred
for ls in [[3],[3,5],[3,7],[3,5,7],[5,7],[3,11],[3,5,11],[7,11,13],[3,5,7,11]]:
    p=4*fred(lambda a,b:a*b,ls)-1
    if not isprime(p): continue
    one=(1,0,p); g=one
    for l in ls: g=compose(g,reduce((l,-2,(p+1)//l)))
    print('p',p,'mod8',p%8,'ells',ls,'order of [prod l_i]:',order(g,one))
# p=3359 example: (4+pi) -> which u?
p=3359; one=(1,0,p)
f3=reduce((3,-2,(p+1)//3)); f5=reduce((5,-2,(p+1)//5))
for s3 in (3,-3):
  for s5 in (3,-3):
    if compose(power(f3,s3,one),power(f5,s5,one))==one: print('3359 trivial u=',(s3,s5))
print('3359 prime',isprime(3359),'h',len(classgroup(-4*3359)))
