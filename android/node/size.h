// Android names the size in an iovec differently. It is the same type, and the bindings of the database library need the usual name.
#include <stddef.h>
#include <linux/types.h>
#define __kernel_size_t size_t
