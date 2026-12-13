import sys; sys.path.insert(0,'.')
from forms import isprime, classgroup
def legendre(a,p):
    a%=p
    if a==0: return 0
    return 1 if pow(a,(p-1)//2,p)==1 else -1
def npts(A,p):  # #E(F_p) for y^2=x^3+Ax^2+x
    return p+1+sum(legendre(x*x*x+A*x*x+x,p) for x in range(p))
def ws(A,p):
    i3=pow(3,-1,p); i27=pow(27,-1,p)
    return ((3-A*A)*i3%p, (2*A**3-9*A)*i27%p)
def key(a,b,p):  # canonical rep of F_p-iso class of y^2=x^3+ax+b
    return min(((pow(u,4,p)*a)%p,(pow(u,6,p)*b)%p) for u in range(1,p))
rep=[]
for p in range(11,700):
    if not isprime(p) or p%4!=3: continue
    floor={}; surf={}
    for A in range(p):
        if (A*A-4)%p==0: continue
        if npts(A,p)!=p+1: continue
        rat2 = 1 + (2 if legendre(A*A-4,p)==1 else 0)
        k=key(*ws(A,p),p)
        (floor if rat2==1 else surf).setdefault(k,[]).append(A)
    h=len(classgroup(-4*p))
    multi=[v for v in floor.values() if len(v)>1]
    rep.append((p,p%8,h,len(floor),len(multi),'A=0 floor' if any(0 in v for v in floor.values()) else 'A=0 NOT floor'))
bad=[r for r in rep if r[2]!=r[3] or r[4]!=0 or r[5]!='A=0 floor']
print('checked',len(rep),'primes; failures:',bad)
print(rep[:6])
