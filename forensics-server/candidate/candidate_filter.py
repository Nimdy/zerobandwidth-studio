"""Private candidate. Derived from pinned production deny owner; not production policy."""
import errno

def restrict_gpu_syscalls(lib):
    # Use the exact already-loaded owner's ctypes argument record.
    ArgCmp = lib.seccomp_rule_add_array.argtypes[-1]._type_
    ctx = lib.seccomp_init(0x7fff0000)
    if not ctx:
        raise RuntimeError('seccomp_init failed')
    def deny(name, error=errno.EPERM, conditions=()):
        number = lib.seccomp_syscall_resolve_name(name.encode('ascii'))
        if number == -1:
            return
        array = (ArgCmp * len(conditions))(*conditions)
        result = lib.seccomp_rule_add_array(ctx, 0x00050000 | error, number, len(conditions), array)
        if result != 0:
            raise RuntimeError('seccomp rule failed ' + name + ': ' + str(result))
    try:
        for name in ('socketpair','connect','accept','accept4','sendto','sendmsg','sendmmsg','recvfrom','recvmsg','recvmmsg','fork','vfork','unshare','setns','ptrace','process_vm_readv','process_vm_writev','pidfd_getfd','open_by_handle_at','name_to_handle_at','mount','umount2','pivot_root','chroot','fsopen','fsconfig','fsmount','move_mount','open_tree','mount_setattr','bpf','perf_event_open','io_uring_setup','io_uring_enter','io_uring_register','keyctl','add_key','request_key','kexec_load','kexec_file_load','reboot','swapon','swapoff','init_module','finit_module','delete_module','userfaultfd','chmod','fchmod','fchmodat','fchmodat2','chown','fchown','lchown','fchownat','utime','utimes','futimesat','utimensat','prctl','kill','tkill','tgkill'):
            deny(name)
        # PRIVATE candidate only: exact new network syscall shape.
        # NE rules form OR; every other domain/type/protocol remains denied.
        deny('socket', conditions=(ArgCmp(0,1,1,0),))
        deny('socket', conditions=(ArgCmp(1,1,524293,0),))
        deny('socket', conditions=(ArgCmp(2,1,0,0),))
        deny('listen', conditions=(ArgCmp(1,1,128,0),))
        # Final-image filter: no later exec/filter/capability/credential mutation.
        for name in ('execve','execveat','seccomp','capset','setuid','setreuid','setresuid','setfsuid','setgid','setregid','setresgid','setfsgid','setgroups','setuid32','setreuid32','setresuid32','setfsuid32','setgid32','setregid32','setresgid32','setfsgid32','setgroups32'):
            deny(name)
        deny('clone3', errno.ENOSYS)
        for name in ('pidfd_send_signal','process_madvise','process_mrelease','setrlimit','sched_setaffinity','sched_setscheduler','sched_setparam','setpriority','ioprio_set','kcmp'):
            deny(name)
        # Allow querying limits, never modifying this or another process.
        deny('prlimit64',conditions=(ArgCmp(2,1,0,0),))
        # Linux aarch64/x86_64 clone flags are arg0. Require shared thread group;
        # all tasks are independently capped by the verified cgroup pids.max.
        deny('clone', conditions=(ArgCmp(0,7,0x00010000,0),))
        # Namespaces and ptrace cannot be requested even together with CLONE_THREAD.
        for flag in (0x00800000,0x02000000,0x04000000,0x08000000,0x10000000,0x20000000,0x40000000,0x80000000,0x00002000):
            deny('clone', conditions=(ArgCmp(0,7,flag,flag),))
        # CPU has no device grants. The additive GPU profile grants ioctl only
        # on its exact observed CUDA character nodes through Landlock.
        if lib.seccomp_load(ctx) != 0:
            raise RuntimeError('seccomp_load failed')
    finally:
        lib.seccomp_release(ctx)
