# Fuentes públicas de Railway

Selección de extractos de la consulta. La huella corresponde al Markdown completo consultado.

## [pricing/cost-control](https://docs.railway.com/pricing/cost-control)

[Markdown](https://docs.railway.com/pricing/cost-control.md) · SHA-256 `e60c3333d2c59763fc10af253540a65d1d8c7a9d7c879e7aac864dec9dee006c`

> Once your resource usage hits the specified hard limit, all your workloads will be taken offline to prevent them from incurring further resource usage. Think of the hard limit as the absolute maximum amount you're willing to spend on your infrastructure.

> The minimum amount you can specify as the hard limit is $10.

## [cli/usage](https://docs.railway.com/cli/usage)

[Markdown](https://docs.railway.com/cli/usage.md) · SHA-256 `04e32db112b223ef35360f0c560cb1b6b18ab3462f25408d7485023f84bdab30`

> The `--target` values are `workspace` for compute usage and `agent` for Railway Agent usage.

> | `--hard <DOLLARS>` | Hard limit. Use `0` or a whole-dollar value from `$10` to `$500,000` |

## [pricing/plans](https://docs.railway.com/pricing/plans)

[Markdown](https://docs.railway.com/pricing/plans.md) · SHA-256 `46fda2b0885a6b50a78a31aa88e53a3ff08f1dd6ebf36512c03fd17e1d0567ff`

> On top of the base subscription fee above, Railway charges for the resources that you consume.

> | **RAM**                                  | $10 / GB / month ($0.000231 / GB / minute)            |

> | **CPU**                                  | $20 / vCPU / month ($0.000463 / vCPU / minute)        |

> | **Network Egress**                       | $0.05 / GB ($0.000000047683716 / KB)                  |

> | [**Volume Storage**](/volumes) | $0.15 / GB / month ($0.000003472222222 / GB / minute) |

## [sandboxes](https://docs.railway.com/sandboxes)

[Markdown](https://docs.railway.com/sandboxes.md) · SHA-256 `bc7bd3d615a55850942956914d31cd4c98a525bdbe0c420dfc070075ce70b76d`

> `destroyAfterIdleMinutes` sets how long a sandbox can sit [idle](#idle-timeout) before Railway automatically destroys it. Set it high enough to cover the gaps between steps in reconnect workflows, and low enough to avoid paying for idle compute. Without it, the sandbox uses the plan default. Set it to `0` to [disable idle destruction](#disable-the-idle-timeout) on Hobby and Pro. See [Idle timeout](#idle-timeout) for the per-plan defaults and finite ranges.

> `sleepAfterIdleMinutes` turns the sandbox's VM off after that many idle minutes, keeping its disk. Omit it and the sandbox never sleeps. See [Sleep when idle](#sleep-when-idle) for what's lost and what wakes it.

> A sandbox's idle timer resets when you run commands or send keepalive heartbeats. Railway also defers idle teardown while an `exec` command is running, including a detached command, while an SSH shell has foreground work, or when a command finished within the idle timeout window.

## [pricing/faqs](https://docs.railway.com/pricing/faqs)

[Markdown](https://docs.railway.com/pricing/faqs.md) · SHA-256 `e4759c16978b5d6ff213a4e4238163417dc1bfd33bb262ba648ad640a248320b`

## [volumes](https://docs.railway.com/volumes)

[Markdown](https://docs.railway.com/volumes.md) · SHA-256 `3f49c25a36cc2d71f938b3751b0d7eb10b5e30bfbb349a0db3a317e0fde56668`

## [projects](https://docs.railway.com/projects)

[Markdown](https://docs.railway.com/projects.md) · SHA-256 `0192e4272b0edd3813e7d8df59c1992e1102bd773fe1cdfe13bda35ffaba53a9`

